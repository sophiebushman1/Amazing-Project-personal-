const STORAGE_KEY = "room-layout-designer";

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

// returns a cleaned copy of a saved layout, or null if it doesn't look right
function cleanLayout(data) {
  if (!data || !Array.isArray(data.rooms) || data.rooms.length === 0) {
    return null;
  }

  const rooms = [];
  for (const r of data.rooms) {
    if (!r || !isNumber(r.widthFt) || !isNumber(r.lengthFt) || !Array.isArray(r.pieces)) {
      return null;
    }
    const pieces = r.pieces.filter(function (p) {
      return p && isNumber(p.x) && isNumber(p.y) && isNumber(p.width) && isNumber(p.length);
    });
    rooms.push({
      id: isNumber(r.id) ? r.id : rooms.length + 1,
      name: String(r.name || "Room").slice(0, 30),
      widthFt: r.widthFt,
      lengthFt: r.lengthFt,
      pieces: pieces.map(function (p) {
        return {
          id: isNumber(p.id) ? p.id : 0,
          type: String(p.type || ""),
          name: String(p.name || "Piece"),
          color: String(p.color || "#cccccc"),
          layer: p.layer === "floor" ? "floor" : "furniture",
          width: p.width,
          length: p.length,
          x: p.x,
          y: p.y,
        };
      }),
    });
  }

  return { rooms: rooms, currentRoomId: data.currentRoomId };
}

function saveToBrowser(layout) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch (error) {
    // storage can be full or blocked, the app still works without it
  }
}

function loadFromBrowser() {
  try {
    return cleanLayout(JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch (error) {
    return null;
  }
}

function downloadJSON(data, fileName) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
