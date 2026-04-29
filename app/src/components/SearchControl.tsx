import { useState, type SubmitEvent } from "react";
import { useMap } from "react-leaflet";

interface NominatimResult {
  place_id: number;
  display_name: string;
  boundingbox: [string, string, string, string];
}

export function SearchControl() {
  const map = useMap();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<NominatimResult[]>([]);
  const [loading, setLoading] = useState(false);

  async function search(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${
          encodeURIComponent(query)
        }&format=json&limit=5`,
        { headers: { "Accept-Language": "en" } },
      );
      setResults(await res.json());
    } finally {
      setLoading(false);
    }
  }

  function selectResult(result: NominatimResult) {
    const [s, n, w, e] = result.boundingbox.map(Number);
    map.fitBounds([[s, w], [n, e]]);
    setResults([]);
    setQuery(result.display_name);
  }

  return (
    <div
      onMouseDown={(e) => e.nativeEvent.stopImmediatePropagation()}
      onDoubleClick={(e) => e.nativeEvent.stopImmediatePropagation()}
      onWheel={(e) => e.nativeEvent.stopImmediatePropagation()}
      style={{
        position: "absolute",
        top: 10,
        right: 10,
        zIndex: 1000,
        background: "white",
        borderRadius: 4,
        boxShadow: "0 1px 5px rgba(0,0,0,0.4)",
        width: 300,
      }}
    >
      <form onSubmit={search} style={{ display: "flex" }}>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search address..."
          style={{
            flex: 1,
            padding: "8px 10px",
            border: "none",
            outline: "none",
            borderRadius: "4px 0 0 4px",
            fontSize: 14,
          }}
        />
        <button
          type="submit"
          disabled={loading}
          style={{
            padding: "8px 12px",
            border: "none",
            background: "#3388ff",
            color: "white",
            cursor: "pointer",
            borderRadius: "0 4px 4px 0",
            fontSize: 14,
          }}
        >
          {loading ? "…" : "Go"}
        </button>
      </form>
      {results.length > 0 && (
        <ul
          style={{
            margin: 0,
            padding: 0,
            listStyle: "none",
            borderTop: "1px solid #eee",
          }}
        >
          {results.map((r) => (
            <li
              key={r.place_id}
              onClick={() => selectResult(r)}
              style={{
                padding: "8px 10px",
                cursor: "pointer",
                fontSize: 13,
                borderBottom: "1px solid #f0f0f0",
              }}
              onMouseEnter={(
                e,
              ) => (e.currentTarget.style.background = "#f5f5f5")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "white")}
            >
              {r.display_name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
