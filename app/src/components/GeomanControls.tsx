// deno-lint-ignore-file no-explicit-any
import { useEffect } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import "@geoman-io/leaflet-geoman-free";
import {
  deleteShape,
  getShapes,
  saveShape,
  updateShape,
} from "../lib/pocketbase.ts";

function normalizeRing(
  coordinates: [number, number][],
): [number, number][] {
  if (coordinates.length < 2) return coordinates;
  const [firstLng, firstLat] = coordinates[0];
  const [lastLng, lastLat] = coordinates[coordinates.length - 1];
  if (firstLng === lastLng && firstLat === lastLat) {
    return coordinates.slice(0, -1);
  }
  return coordinates;
}

function geometryToLayer(geometry: GeoJSON.Geometry): L.Layer | null {
  if (geometry.type !== "Polygon") {
    return L.geoJSON(geometry).getLayers()[0] ?? null;
  }

  const ring = normalizeRing(
    geometry.coordinates[0] as [number, number][],
  ).map(([lng, lat]) => L.latLng(lat, lng));

  if (ring.length < 3) return null;

  return L.polygon(ring);
}

function layerToGeometry(layer: L.Layer): GeoJSON.Geometry {
  return (layer as any).toGeoJSON().geometry;
}

function cloneLatLngs(latLngs: any): any {
  if (Array.isArray(latLngs)) {
    return latLngs.map((ll: any) => cloneLatLngs(ll));
  }
  return L.latLng((latLngs as L.LatLng).lat, (latLngs as L.LatLng).lng);
}

function translateLatLngs(latLngs: any, delta: L.Point, map: L.Map): any {
  if (Array.isArray(latLngs)) {
    return latLngs.map((ll: any) => translateLatLngs(ll, delta, map));
  }
  const pt = map.latLngToLayerPoint(latLngs as L.LatLng);
  return map.layerPointToLatLng(pt.add(delta));
}

function getRing(layer: any): L.LatLng[] {
  const lls = layer.getLatLngs();
  return Array.isArray(lls[0]) ? lls[0] : lls;
}

function setRing(layer: any, ring: L.LatLng[]) {
  const lls = layer.getLatLngs();
  layer.setLatLngs(Array.isArray(lls[0]) ? [ring] : ring);
}

function rotatePx(pt: L.Point, center: L.Point, angle: number): L.Point {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = pt.x - center.x, dy = pt.y - center.y;
  return L.point(
    center.x + dx * cos - dy * sin,
    center.y + dx * sin + dy * cos,
  );
}

function centroidPx(pts: L.LatLng[], map: L.Map): L.Point {
  const px = pts.map((ll) => map.latLngToLayerPoint(ll));
  return L.point(
    px.reduce((s, p) => s + p.x, 0) / px.length,
    px.reduce((s, p) => s + p.y, 0) / px.length,
  );
}

export function GeomanControls({ onError }: { onError?: (msg: string) => void }) {
  const map = useMap();

  useEffect(() => {
    map.pm.addControls({
      position: "topleft",
      drawMarker: false,
      drawCircleMarker: false,
      drawPolyline: false,
      drawPolygon: false,
      drawCircle: false,
      drawText: false,
      editMode: false,
      dragMode: false,
      cutPolygon: false,
      rotateMode: false,
    });

    map.pm.setGlobalOptions({ snappable: true, snapDistance: 10 });

    let dragState:
      | { layer: any; startPoint: L.Point; origLatLngs: any }
      | null = null;
    let rotateState: {
      layer: any;
      centroid: L.Point;
      startAngle: number;
      origRing: L.LatLng[];
    } | null = null;
    let resizeState: {
      layer: any;
      edgeIndices: [number, number];
      normal: L.Point;
      startLayerPoint: L.Point;
      origRingPx: L.Point[];
    } | null = null;

    let editMode = false;
    const container = map.getContainer();

    type LayerHandles = { corners: L.CircleMarker[]; edges: L.CircleMarker[] };
    const handleMap = new Map<number, LayerHandles>();

    let aborted = false;
    const loadedLayers: L.Layer[] = [];

    function removeHandles(id: number) {
      const entry = handleMap.get(id);
      if (!entry) return;
      entry.corners.forEach((h) => h.remove());
      entry.edges.forEach((h) => h.remove());
      handleMap.delete(id);
    }

    function removeAllHandles() {
      [...handleMap.keys()].forEach(removeHandles);
    }

    function refreshHandles() {
      if (!editMode) return;
      map.eachLayer((layer: any) => {
        if (layer.getLatLngs) attachHandles(layer);
      });
    }

    function attachHandles(layer: any) {
      removeHandles(layer._leaflet_id);
      const pts = getRing(layer);
      if (pts.length < 3) return;

      // --- Corner handles (rotation) ---
      const corners: L.CircleMarker[] = pts.map((ll) => {
        const h = L.circleMarker(ll, {
          radius: 6,
          color: "#ff7800",
          fillColor: "#fff",
          fillOpacity: 1,
          weight: 2,
          bubblingMouseEvents: false,
        }).addTo(map);

        h.on("mousedown", (e: L.LeafletMouseEvent) => {
          L.DomEvent.stop(e);
          map.dragging.disable();
          const c = centroidPx(getRing(layer), map);
          rotateState = {
            layer,
            centroid: c,
            startAngle: Math.atan2(e.layerPoint.y - c.y, e.layerPoint.x - c.x),
            origRing: getRing(layer).map((ll) => L.latLng(ll.lat, ll.lng)),
          };
          container.style.cursor = "crosshair";
        });

        return h;
      });

      // --- Edge midpoint handles (resize, any 4-vertex polygon) ---
      const edges: L.CircleMarker[] = [];
      if (pts.length === 4) {
        for (let i = 0; i < 4; i++) {
          const a = pts[i], b = pts[(i + 1) % 4];
          const mid = L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);

          const h = L.circleMarker(mid, {
            radius: 6,
            color: "#3388ff",
            fillColor: "#fff",
            fillOpacity: 1,
            weight: 2,
            bubblingMouseEvents: false,
          }).addTo(map);

          h.on("mousedown", (e: L.LeafletMouseEvent) => {
            L.DomEvent.stop(e);
            map.dragging.disable();
            const origRingPx = getRing(layer).map((ll) =>
              map.latLngToLayerPoint(ll)
            );
            const pa = origRingPx[i], pb = origRingPx[(i + 1) % 4];
            const dx = pb.x - pa.x, dy = pb.y - pa.y;
            const len = Math.sqrt(dx * dx + dy * dy);
            // Unit normal perpendicular to the edge.
            const normal = L.point(-dy / len, dx / len);
            resizeState = {
              layer,
              edgeIndices: [i, (i + 1) % 4],
              normal,
              startLayerPoint: e.layerPoint,
              origRingPx,
            };
            container.style.cursor = "crosshair";
          });

          edges.push(h);
        }
      }

      handleMap.set(layer._leaflet_id, { corners, edges });
    }

    function syncHandles(layer: any, newRing: L.LatLng[]) {
      const entry = handleMap.get(layer._leaflet_id);
      if (!entry) return;
      entry.corners.forEach((h, i) => {
        if (newRing[i]) h.setLatLng(newRing[i]);
      });
      entry.edges.forEach((h, i) => {
        const a = newRing[i], b = newRing[(i + 1) % newRing.length];
        if (a && b) {
          h.setLatLng(L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2));
        }
      });
    }

    function attachDrag(layer: any) {
      layer.on("dblclick", (e: L.LeafletMouseEvent) => {
        L.DomEvent.stop(e);
        if (editMode) {
          editMode = false;
          removeAllHandles();
        }
        map.dragging.disable();
        dragState = {
          layer,
          startPoint: map.latLngToLayerPoint(e.latlng),
          origLatLngs: cloneLatLngs(layer.getLatLngs()),
        };
        container.style.cursor = "grabbing";
      });
    }

    const onMouseMove = (e: MouseEvent) => {
      if (!dragState && !rotateState && !resizeState) return;
      const latlng = map.mouseEventToLatLng(e);
      const layerPoint = map.mouseEventToLayerPoint(e);
      if (dragState) {
        const delta = map.latLngToLayerPoint(latlng).subtract(
          dragState.startPoint,
        );
        dragState.layer.setLatLngs(
          translateLatLngs(dragState.origLatLngs, delta, map),
        );
        dragState.layer.fire("pm:drag");
      } else if (rotateState) {
        const { layer, centroid, startAngle, origRing } = rotateState;
        const angle =
          Math.atan2(layerPoint.y - centroid.y, layerPoint.x - centroid.x) -
          startAngle;
        const newRing = origRing.map((ll) =>
          map.layerPointToLatLng(
            rotatePx(map.latLngToLayerPoint(ll), centroid, angle),
          )
        );
        setRing(layer, newRing);
        layer.fire("pm:drag");
        syncHandles(layer, newRing);
      } else if (resizeState) {
        const { layer, edgeIndices, normal, startLayerPoint, origRingPx } =
          resizeState;
        const delta = layerPoint.subtract(startLayerPoint);
        const projection = delta.x * normal.x + delta.y * normal.y;
        const newRing = origRingPx.map((pt, idx) => {
          const moved = edgeIndices.includes(idx)
            ? L.point(
              pt.x + normal.x * projection,
              pt.y + normal.y * projection,
            )
            : pt;
          return map.layerPointToLatLng(moved);
        });
        setRing(layer, newRing);
        layer.fire("pm:drag");
        syncHandles(layer, newRing);
      }
    };

    const onMouseUp = () => {
      const active = dragState?.layer ?? rotateState?.layer ??
        resizeState?.layer;
      if (!active) return;
      map.dragging.enable();
      container.style.cursor = "";
      const layer = active;
      dragState = null;
      rotateState = null;
      resizeState = null;
      map.fire("pm:edit", { layer });
      if (editMode) attachHandles(layer);
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);

    getShapes().then((records) => {
      if (aborted) return;
      for (const record of records) {
        const layer = geometryToLayer(record.geometry) as any;
        if (!layer) continue;
        layer._pbId = record.id;
        layer.addTo(map);
        loadedLayers.push(layer);
        attachDrag(layer);
        if (editMode) attachHandles(layer);
        map.fire("shape:loaded", { layer });
      }
    }).catch((err) => onError?.(err instanceof Error ? err.message : String(err)));

    const onCreate = (e: { layer: L.Layer }) => {
      const layer = e.layer as any;
      attachDrag(layer);
      if (editMode) attachHandles(layer);
      saveShape(layerToGeometry(layer))
        .then((record) => { layer._pbId = record.id; })
        .catch((err) => {
          removeHandles(layer._leaflet_id);
          map.removeLayer(layer);
          alert(`Failed to save shape: ${err instanceof Error ? err.message : String(err)}`);
        });
    };

    const onEdit = (e: { layer: L.Layer }) => {
      const layer = e.layer as any;
      if (layer._pbId) updateShape(layer._pbId, layerToGeometry(layer))
        .catch((err) => alert(`Failed to update shape: ${err instanceof Error ? err.message : String(err)}`));
    };

    const onRemove = (e: { layer: L.Layer }) => {
      const layer = e.layer as any;
      removeHandles(layer._leaflet_id);
      if (layer._pbId) deleteShape(layer._pbId)
        .catch((err) => alert(`Failed to delete shape: ${err instanceof Error ? err.message : String(err)}`));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "r") {
        if (map.pm.globalDrawModeEnabled()) {
          map.pm.disableDraw();
        } else {
          map.pm.enableDraw("Rectangle");
        }
      }
      if (e.key === "e") {
        editMode = !editMode;
        if (editMode) {
          map.eachLayer((layer: any) => {
            if (layer.getLatLngs) attachHandles(layer);
          });
        } else {
          removeAllHandles();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    map.on("pm:create", onCreate);
    map.on("pm:edit", onEdit);
    map.on("pm:remove", onRemove);
    map.on("zoomend", refreshHandles);

    return () => {
      aborted = true;
      removeAllHandles();
      loadedLayers.forEach((layer) => map.removeLayer(layer));
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      map.off("pm:create", onCreate);
      map.off("pm:edit", onEdit);
      map.off("pm:remove", onRemove);
      map.off("zoomend", refreshHandles);
      map.pm.removeControls();
    };
  }, [map]);

  return null;
}
