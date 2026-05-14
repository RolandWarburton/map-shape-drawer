import { useEffect, useState } from "react";
import { MapContainer, TileLayer } from "react-leaflet";
import { GeomanControls } from "./components/GeomanControls.tsx";
import { DimensionLabels } from "./components/DimensionLabels.tsx";
import { SearchControl } from "./components/SearchControl.tsx";
import { Login } from "./components/Login.tsx";
import { pb } from "./lib/pocketbase.ts";

export default function App() {
  const [authed, setAuthed] = useState(pb.authStore.isValid);
  const [mapsSession, setMapsSession] = useState<
    { session: string; key: string } | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!pb.authStore.isValid) return;

    pb.collection("_superusers").authRefresh().catch(() => {
      pb.authStore.clear();
      setAuthed(false);
    });
  }, []);

  useEffect(() => {
    if (!authed) return;

    fetch("/api/maps-session", {
      headers: { "Authorization": pb.authStore.token },
    })
      .then((res) => {
        if (!res.ok) {
          throw new Error(
            `Maps session error: ${res.status} ${res.statusText}`,
          );
        }
        return res.json();
      })
      .then(({ session, key }) => setMapsSession({ session, key })).catch((e) =>
        setError(e.message)
      );
  }, [authed]);

  if (!authed) {
    return <Login onLogin={() => setAuthed(true)} />;
  }

  if (error) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          height: "100%",
          fontFamily: "sans-serif",
        }}
      >
        <pre style={{ color: "red" }}>{error}</pre>
      </div>
    );
  }

  if (!mapsSession) return null;
  return (
    <MapContainer
      className="map-container"
      center={[-37.8136, 144.9631]}
      zoom={12}
      maxZoom={22}
    >
      <TileLayer
        url={`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${mapsSession.session}&key=${mapsSession.key}`}
        maxNativeZoom={22}
        maxZoom={22}
        tileSize={256}
      />
      <GeomanControls onError={setError} />
      <DimensionLabels />
      <SearchControl />
    </MapContainer>
  );
}
