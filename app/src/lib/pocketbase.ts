import PocketBase from "pocketbase";

const pb = new PocketBase(globalThis.location.origin);

export { pb };

export function login(email: string, password: string) {
  // to search users instead of _superusers
  // pb.collection("users")
  return pb.collection("_superusers").authWithPassword(email, password);
}

export function logout() {
  pb.authStore.clear();
}

export async function getShapes() {
  const records = await pb.collection("shapes").getFullList({
    sort: "-id",
    requestKey: null,
  });
  return records;
}

export async function saveShape(geometry: GeoJSON.Geometry) {
  const record = await pb.collection("shapes").create({ geometry });
  return record;
}

export async function updateShape(id: string, geometry: GeoJSON.Geometry) {
  const record = await pb.collection("shapes").update(id, { geometry });
  return record;
}

export async function deleteShape(id: string) {
  await pb.collection("shapes").delete(id);
}
