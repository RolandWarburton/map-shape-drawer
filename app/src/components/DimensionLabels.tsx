// deno-lint-ignore-file no-explicit-any
import { useEffect, useRef } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";

const MIN_LABEL_SIDE_PX = 60;
const MIN_LABEL_FONT_SIZE = 9;
const MAX_LABEL_FONT_SIZE = 32;
const LABEL_FONT_SCALE_DIVISOR = 10; // how font size scales with the length of the edge

function formatDistanceMeters(distance: number): string {
  return `${distance.toFixed(1)} m`;
}

function buildLabels(layer: L.Layer, map: L.Map): L.Marker[] {
  try {
    const geo = (layer as any).toGeoJSON?.();
    if (!geo) return [];

    let coords: [number, number][];
    if (geo.geometry.type === "Polygon") coords = geo.geometry.coordinates[0];
    else if (geo.geometry.type === "LineString") {
      coords = geo.geometry.coordinates;
    } else return [];

    if (coords.length < 2) return [];

    // First pass: compute per-side data, filtering out sides too short to label.
    type SideData = { mid: L.LatLng; label: string; fontSize: number };
    const sides: SideData[] = [];
    for (let i = 0; i < Math.min(2, coords.length - 1); i++) {
      const p1 = L.latLng(coords[i][1], coords[i][0]);
      const p2 = L.latLng(coords[i + 1][1], coords[i + 1][0]);
      const px1 = map.latLngToContainerPoint(p1);
      const px2 = map.latLngToContainerPoint(p2);
      const pxLen = Math.sqrt((px2.x - px1.x) ** 2 + (px2.y - px1.y) ** 2);
      if (pxLen < MIN_LABEL_SIDE_PX) continue;
      const dist = p1.distanceTo(p2);
      sides.push({
        mid: L.latLng((p1.lat + p2.lat) / 2, (p1.lng + p2.lng) / 2),
        label: formatDistanceMeters(dist),
        fontSize: Math.round(
          Math.min(
            Math.max(pxLen / LABEL_FONT_SCALE_DIVISOR, MIN_LABEL_FONT_SIZE),
            MAX_LABEL_FONT_SIZE,
          ),
        ),
      });
    }

    // Use the larger font size for both labels so they appear uniform.
    const fontSize = Math.max(...sides.map((s) => s.fontSize));
    const markers: L.Marker[] = sides.map(({ mid, label }) =>
      L.marker(mid, {
        icon: L.divIcon({
          className: "dimension-label",
          html: `<span style="font-size:${fontSize}px">${label}</span>`,
          iconSize: undefined,
          iconAnchor: undefined,
        }),
        interactive: false,
        zIndexOffset: 500,
      }).addTo(map)
    );
    return markers;
  } catch {
    return [];
  }
}

export function DimensionLabels() {
  const map = useMap();
  type LayerEntry = {
    layer: L.Layer;
    markers: L.Marker[];
    dragHandler: () => void;
  };
  const layersRef = useRef<Map<number, LayerEntry>>(new Map());
  const previewMarkersRef = useRef<L.Marker[]>([]);
  const workingLayerRef = useRef<L.Layer | null>(null);

  function removeLabels(id: number) {
    const entry = layersRef.current.get(id);
    if (!entry) return;
    entry.markers.forEach((m) => m.remove());
    (entry.layer as any).off("pm:drag", entry.dragHandler);
    layersRef.current.delete(id);
  }

  function setLabels(layer: L.Layer) {
    const id = (layer as any)._leaflet_id as number;
    removeLabels(id);
    const markers = buildLabels(layer, map);
    const dragHandler = () => {
      const e = layersRef.current.get(id)!;
      e.markers.forEach((m) => m.remove());
      e.markers = buildLabels(layer, map);
    };
    (layer as any).on("pm:drag", dragHandler);
    layersRef.current.set(id, { layer, markers, dragHandler });
  }

  function clearPreview() {
    previewMarkersRef.current.forEach((m) => m.remove());
    previewMarkersRef.current = [];
  }

  useEffect(() => {
    const onDrawStart = (e: any) => {
      workingLayerRef.current = e.workingLayer;
    };

    const onDrawEnd = () => {
      workingLayerRef.current = null;
      clearPreview();
    };

    const onMouseMove = () => {
      const layer = workingLayerRef.current;
      if (!layer) return;
      clearPreview();
      previewMarkersRef.current = buildLabels(layer, map);
    };

    const onCreate = (e: any) => {
      clearPreview();
      setLabels(e.layer);
    };
    const onEdit = (e: any) => setLabels(e.layer);
    const onRemove = (e: any) => removeLabels((e.layer as any)._leaflet_id);
    const onShapeLoaded = (e: any) => setLabels(e.layer);
    const onZoom = () => {
      for (const { layer } of [...layersRef.current.values()]) {
        setLabels(layer);
      }
    };

    map.on("pm:drawstart", onDrawStart);
    map.on("pm:drawend", onDrawEnd);
    map.on("mousemove", onMouseMove);
    map.on("pm:create", onCreate);
    map.on("pm:edit", onEdit);
    map.on("pm:remove", onRemove);
    map.on("shape:loaded", onShapeLoaded);
    map.on("zoomend", onZoom);

    return () => {
      map.off("pm:drawstart", onDrawStart);
      map.off("pm:drawend", onDrawEnd);
      map.off("mousemove", onMouseMove);
      map.off("pm:create", onCreate);
      map.off("pm:edit", onEdit);
      map.off("pm:remove", onRemove);
      map.off("shape:loaded", onShapeLoaded);
      map.off("zoomend", onZoom);
      clearPreview();
      layersRef.current.forEach((entry) => {
        entry.markers.forEach((m) => m.remove());
        (entry.layer as any).off("pm:drag", entry.dragHandler);
      });
    };
  }, [map]);

  return null;
}
