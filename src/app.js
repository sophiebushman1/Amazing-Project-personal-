// sizes are stored in feet and converted to px when drawn
const PIXELS_PER_FOOT = 40;
const MIN_ROOM_FEET = 4;
const MAX_ROOM_FEET = 60;
const MIN_PIECE_FEET = 0.5;
const MAX_PIECE_FEET = 30;
const CUSTOM = "custom";

// each room keeps its own size and furniture
const rooms = [];
let nextRoomId = 1;
let room = null;

const selectedSizes = {};
FURNITURE_CATALOG.forEach(function (item) {
  selectedSizes[item.type] = { width: item.sizes[0].width, length: item.sizes[0].length };
});

// pieces in the current room. x, y are the top-left corner in feet
let placedPieces = [];
let nextPieceId = 1;
let selectedId = null;

const SNAP_FEET = 0.5;

const roomForm = document.getElementById("room-form");
const widthInput = document.getElementById("room-width");
const lengthInput = document.getElementById("room-length");
const roomError = document.getElementById("room-error");
const roomEl = document.getElementById("room");
const roomLabel = document.getElementById("room-label");
const roomTabs = document.getElementById("room-tabs");
const selectionBar = document.getElementById("selection-bar");
const selectionName = document.getElementById("selection-name");
const selWidth = document.getElementById("sel-width");
const selLength = document.getElementById("sel-length");
const furnitureList = document.getElementById("furniture-list");
const pieceCount = document.getElementById("piece-count");
const clearRoomButton = document.getElementById("clear-room");
const dragReadout = document.getElementById("drag-readout");
const overlapWarning = document.getElementById("overlap-warning");

let drag = null;

let panelDrag = null;

function feetToPixels(feet) {
  return feet * PIXELS_PER_FOOT;
}

function formatFeet(feet) {
  return String(Math.round(feet * 100) / 100);
}

function formatSize(width, length) {
  return formatFeet(width) + " ft × " + formatFeet(length) + " ft";
}

function renderRoom() {
  roomEl.style.width = feetToPixels(room.widthFt) + "px";
  roomEl.style.height = feetToPixels(room.lengthFt) + "px";
  roomLabel.textContent = room.name + ": " + formatSize(room.widthFt, room.lengthFt);
  saveLayout();
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function snap(feet) {
  return Math.round(feet / SNAP_FEET) * SNAP_FEET;
}

function keepInsideRoom(piece) {
  piece.x = clamp(piece.x, 0, Math.max(0, room.widthFt - piece.width));
  piece.y = clamp(piece.y, 0, Math.max(0, room.lengthFt - piece.length));
}

function spotTaken(x, y) {
  return placedPieces.some(function (piece) {
    return piece.x === x && piece.y === y;
  });
}

function addPiece(type, dropCenter) {
  const item = FURNITURE_CATALOG.find(function (entry) {
    return entry.type === type;
  });
  const size = selectedSizes[type];

  const piece = {
    id: nextPieceId++,
    type: item.type,
    name: item.name,
    color: item.color,
    layer: item.layer || "furniture",
    width: size.width,
    length: size.length,
    x: 0,
    y: 0,
  };

  const center = dropCenter || { x: room.widthFt / 2, y: room.lengthFt / 2 };
  piece.x = snap(center.x - size.width / 2);
  piece.y = snap(center.y - size.length / 2);
  keepInsideRoom(piece);

  // shift it a bit so repeated adds don't stack exactly
  let tries = 0;
  while (!dropCenter && spotTaken(piece.x, piece.y) && tries < 20) {
    piece.x += SNAP_FEET;
    piece.y += SNAP_FEET;
    keepInsideRoom(piece);
    tries++;
  }

  placedPieces.push(piece);
  selectPiece(piece.id);
}

// touching edges is fine, rugs don't count
function piecesOverlap(a, b) {
  if (a.layer === "floor" || b.layer === "floor") {
    return false;
  }
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.length &&
    b.y < a.y + a.length
  );
}

function findOverlaps() {
  const ids = new Set();
  for (let i = 0; i < placedPieces.length; i++) {
    for (let j = i + 1; j < placedPieces.length; j++) {
      if (piecesOverlap(placedPieces[i], placedPieces[j])) {
        ids.add(placedPieces[i].id);
        ids.add(placedPieces[j].id);
      }
    }
  }
  return ids;
}

function updateOverlaps() {
  const ids = findOverlaps();
  roomEl.querySelectorAll(".piece").forEach(function (el) {
    el.classList.toggle("overlap", ids.has(Number(el.dataset.id)));
  });
  overlapWarning.textContent = ids.size > 0 ? ids.size + " pieces overlap" : "";
}

function renderPieces() {
  roomEl.querySelectorAll(".piece").forEach(function (el) {
    el.remove();
  });

  placedPieces.forEach(function (piece) {
    const el = document.createElement("div");
    el.className = "piece";
    if (piece.layer === "floor") {
      el.classList.add("piece-floor");
    }
    if (piece.id === selectedId) {
      el.classList.add("selected");
    }
    el.dataset.id = piece.id;
    el.style.left = feetToPixels(piece.x) + "px";
    el.style.top = feetToPixels(piece.y) + "px";
    el.style.width = feetToPixels(piece.width) + "px";
    el.style.height = feetToPixels(piece.length) + "px";
    el.style.backgroundColor = piece.color;
    el.title = piece.name + " — " + formatSize(piece.width, piece.length);

    const smallSide = Math.min(feetToPixels(piece.width), feetToPixels(piece.length));
    if (smallSide < 50) {
      el.classList.add("piece-compact");
    }

    const name = document.createElement("span");
    name.className = "piece-name";
    name.textContent = piece.name;

    const size = document.createElement("span");
    size.className = "piece-size";
    size.textContent = formatFeet(piece.width) + " × " + formatFeet(piece.length);

    el.append(name, size);
    roomEl.appendChild(el);
  });

  const count = placedPieces.length;
  pieceCount.textContent = count + (count === 1 ? " piece" : " pieces");
  clearRoomButton.disabled = count === 0;
  roomEl.classList.toggle("empty", count === 0);
  updateOverlaps();
  saveLayout();
}

function pointerToFeet(event) {
  const rect = roomEl.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / PIXELS_PER_FOOT,
    y: (event.clientY - rect.top) / PIXELS_PER_FOOT,
  };
}

function updateDragReadout(piece) {
  dragReadout.textContent =
    piece.name + ": " + formatFeet(piece.x) + " ft from left, " +
    formatFeet(piece.y) + " ft from top";
}

function getSelected() {
  return placedPieces.find(function (p) {
    return p.id === selectedId;
  });
}

function selectPiece(id) {
  selectedId = id;
  renderPieces();
  renderSelectionBar();
}

function renderSelectionBar() {
  const piece = getSelected();
  selectionBar.hidden = !piece;
  if (!piece) {
    return;
  }
  selectionName.textContent = piece.name;
  selWidth.value = piece.width;
  selLength.value = piece.length;
  selWidth.classList.remove("invalid");
  selLength.classList.remove("invalid");
}

function handleSelectedResize() {
  const piece = getSelected();
  const width = readPieceFeet(selWidth);
  const length = readPieceFeet(selLength);
  if (!piece || width === null || length === null) {
    return;
  }
  piece.width = width;
  piece.length = length;
  keepInsideRoom(piece);
  renderPieces();
}

// turn 90° around its center
function rotateSelected() {
  const piece = getSelected();
  if (!piece) {
    return;
  }
  const centerX = piece.x + piece.width / 2;
  const centerY = piece.y + piece.length / 2;
  const oldWidth = piece.width;
  piece.width = piece.length;
  piece.length = oldWidth;
  piece.x = snap(centerX - piece.width / 2);
  piece.y = snap(centerY - piece.length / 2);
  keepInsideRoom(piece);
  renderPieces();
  renderSelectionBar();
}

function duplicateSelected() {
  const piece = getSelected();
  if (!piece) {
    return;
  }
  const copy = Object.assign({}, piece, {
    id: nextPieceId++,
    x: piece.x + 1,
    y: piece.y + 1,
  });
  keepInsideRoom(copy);
  placedPieces.push(copy);
  selectPiece(copy.id);
}

function deleteSelected() {
  const index = placedPieces.findIndex(function (p) {
    return p.id === selectedId;
  });
  if (index === -1) {
    return;
  }
  placedPieces.splice(index, 1);
  selectPiece(null);
}

function handleKeyDown(event) {
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName);
  if (typing || selectedId === null) {
    return;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    deleteSelected();
  } else if (event.key === "Escape") {
    selectPiece(null);
  } else if (event.key === "r" || event.key === "R") {
    rotateSelected();
  } else if (event.key.startsWith("Arrow")) {
    event.preventDefault();
    const step = event.shiftKey ? 1 : SNAP_FEET;
    const moves = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    nudgeSelected(moves[event.key][0], moves[event.key][1]);
  }
}

function nudgeSelected(dx, dy) {
  const piece = getSelected();
  if (!piece) {
    return;
  }
  piece.x += dx;
  piece.y += dy;
  keepInsideRoom(piece);
  renderPieces();
}

function handlePointerDown(event) {
  if (event.button !== 0) {
    return;
  }
  const el = event.target.closest(".piece");
  if (!el) {
    selectPiece(null);
    return;
  }

  const piece = placedPieces.find(function (p) {
    return p.id === Number(el.dataset.id);
  });
  if (piece.id !== selectedId) {
    selectedId = piece.id;
    renderSelectionBar();
    roomEl.querySelectorAll(".piece.selected").forEach(function (other) {
      other.classList.remove("selected");
    });
    el.classList.add("selected");
  }
  const pointer = pointerToFeet(event);

  drag = {
    piece: piece,
    el: el,
    // keep the grab point under the cursor
    grabX: pointer.x - piece.x,
    grabY: pointer.y - piece.y,
  };

  el.classList.add("dragging");
  el.setPointerCapture(event.pointerId);
  updateDragReadout(piece);
  event.preventDefault();
}

function handlePointerMove(event) {
  if (!drag) {
    return;
  }

  const pointer = pointerToFeet(event);
  const piece = drag.piece;
  piece.x = snap(pointer.x - drag.grabX);
  piece.y = snap(pointer.y - drag.grabY);
  keepInsideRoom(piece);

  drag.el.style.left = feetToPixels(piece.x) + "px";
  drag.el.style.top = feetToPixels(piece.y) + "px";
  updateDragReadout(piece);
  updateOverlaps();
}

function handlePointerUp() {
  if (!drag) {
    return;
  }
  drag.el.classList.remove("dragging");
  drag = null;
  dragReadout.textContent = "";
  saveLayout();
}

function isOverRoom(event) {
  const rect = roomEl.getBoundingClientRect();
  return (
    event.clientX >= rect.left && event.clientX <= rect.right &&
    event.clientY >= rect.top && event.clientY <= rect.bottom
  );
}

function moveGhost(event) {
  const ghost = panelDrag.ghost;
  ghost.style.left = event.clientX - ghost.offsetWidth / 2 + "px";
  ghost.style.top = event.clientY - ghost.offsetHeight / 2 + "px";
}

function startPanelDrag(item, event) {
  if (event.button !== 0) {
    return;
  }
  const size = selectedSizes[item.type];

  const ghost = document.createElement("div");
  ghost.className = "piece drag-ghost";
  ghost.style.width = feetToPixels(size.width) + "px";
  ghost.style.height = feetToPixels(size.length) + "px";
  ghost.style.background = item.color;
  ghost.textContent = item.name;
  document.body.appendChild(ghost);

  panelDrag = { item: item, ghost: ghost };
  moveGhost(event);
  document.body.classList.add("is-dragging");
  event.preventDefault();
}

function handlePanelDragMove(event) {
  if (!panelDrag) {
    return;
  }
  moveGhost(event);
  roomEl.classList.toggle("drop-target", isOverRoom(event));
}

function handlePanelDragEnd(event) {
  if (!panelDrag) {
    return;
  }
  if (event.type === "pointerup" && isOverRoom(event)) {
    addPiece(panelDrag.item.type, pointerToFeet(event));
  }
  panelDrag.ghost.remove();
  panelDrag = null;
  roomEl.classList.remove("drop-target");
  document.body.classList.remove("is-dragging");
}

function clearRoom() {
  placedPieces.length = 0;
  selectPiece(null);
}

function readFeet(input) {
  const value = parseFloat(input.value);
  const valid = !Number.isNaN(value) && value >= MIN_ROOM_FEET && value <= MAX_ROOM_FEET;
  input.parentElement.classList.toggle("invalid", !valid);
  return valid ? value : null;
}

function handleRoomSubmit(event) {
  event.preventDefault();

  const width = readFeet(widthInput);
  const length = readFeet(lengthInput);

  if (width === null || length === null) {
    roomError.textContent =
      "Room sides must be between " + MIN_ROOM_FEET + " and " + MAX_ROOM_FEET + " ft.";
    return;
  }

  roomError.textContent = "";
  room.widthFt = width;
  room.lengthFt = length;
  placedPieces.forEach(keepInsideRoom);
  renderRoom();
  renderPieces();
}

function sizeSwatch(swatch, width, length) {
  const MAX_PX = 36;
  const scale = MAX_PX / Math.max(width, length);
  swatch.style.width = Math.max(6, width * scale) + "px";
  swatch.style.height = Math.max(6, length * scale) + "px";
}

function setSelectedSize(type, width, length, row) {
  selectedSizes[type] = { width: width, length: length };
  row.querySelector(".furniture-size").textContent = formatSize(width, length);
  sizeSwatch(row.querySelector(".furniture-swatch"), width, length);
}

function readPieceFeet(input) {
  const value = parseFloat(input.value);
  const valid = !Number.isNaN(value) && value >= MIN_PIECE_FEET && value <= MAX_PIECE_FEET;
  input.classList.toggle("invalid", !valid);
  return valid ? value : null;
}

function makeFeetInput(labelText, value) {
  const label = document.createElement("label");
  label.className = "custom-field";
  label.textContent = labelText;

  const input = document.createElement("input");
  input.type = "number";
  input.min = MIN_PIECE_FEET;
  input.max = MAX_PIECE_FEET;
  input.step = "0.25";
  input.value = value;

  const unit = document.createElement("span");
  unit.textContent = "ft";

  label.append(input, unit);
  return { label: label, input: input };
}

function buildFurnitureRow(item) {
  const li = document.createElement("li");
  li.className = "furniture-item";
  li.dataset.type = item.type;

  const header = document.createElement("div");
  header.className = "furniture-header";

  const swatchBox = document.createElement("div");
  swatchBox.className = "swatch-box";
  const swatch = document.createElement("div");
  swatch.className = "furniture-swatch";
  swatch.style.background = item.color;
  swatchBox.appendChild(swatch);

  const info = document.createElement("div");
  info.className = "furniture-info";
  const name = document.createElement("span");
  name.className = "furniture-name";
  name.textContent = item.name;
  const size = document.createElement("span");
  size.className = "furniture-size";
  info.append(name, size);

  const addButton = document.createElement("button");
  addButton.type = "button";
  addButton.className = "btn btn-add";
  addButton.textContent = "+ Add";
  addButton.setAttribute("aria-label", "Add " + item.name + " to the room");
  addButton.addEventListener("click", function () {
    addPiece(item.type);
  });

  header.append(swatchBox, info, addButton);

  header.classList.add("drag-handle");
  header.title = "Drag into the room";
  header.addEventListener("pointerdown", function (event) {
    if (event.target.closest("button")) {
      return;
    }
    startPanelDrag(item, event);
  });

  const select = document.createElement("select");
  select.className = "size-select";
  select.setAttribute("aria-label", item.name + " size");
  item.sizes.forEach(function (preset, index) {
    const option = document.createElement("option");
    option.value = index;
    option.textContent = preset.label + " (" + formatFeet(preset.width) + " × " + formatFeet(preset.length) + ")";
    select.appendChild(option);
  });
  const customOption = document.createElement("option");
  customOption.value = CUSTOM;
  customOption.textContent = "Custom…";
  select.appendChild(customOption);

  const custom = document.createElement("div");
  custom.className = "custom-size";
  custom.hidden = true;
  const widthField = makeFeetInput("W", item.sizes[0].width);
  const lengthField = makeFeetInput("L", item.sizes[0].length);
  custom.append(widthField.label, lengthField.label);

  select.addEventListener("change", function () {
    if (select.value === CUSTOM) {
      custom.hidden = false;
      widthField.input.value = selectedSizes[item.type].width;
      lengthField.input.value = selectedSizes[item.type].length;
      widthField.input.focus();
    } else {
      custom.hidden = true;
      const preset = item.sizes[Number(select.value)];
      setSelectedSize(item.type, preset.width, preset.length, li);
    }
  });

  function handleCustomInput() {
    const width = readPieceFeet(widthField.input);
    const length = readPieceFeet(lengthField.input);
    if (width !== null && length !== null) {
      setSelectedSize(item.type, width, length, li);
    }
  }
  widthField.input.addEventListener("input", handleCustomInput);
  lengthField.input.addEventListener("input", handleCustomInput);

  li.append(header, select, custom);
  setSelectedSize(item.type, item.sizes[0].width, item.sizes[0].length, li);
  return li;
}

function renderFurnitureList() {
  furnitureList.innerHTML = "";
  FURNITURE_CATALOG.forEach(function (item) {
    furnitureList.appendChild(buildFurnitureRow(item));
  });
}

function createRoom(name) {
  const newRoom = {
    id: nextRoomId++,
    name: name,
    widthFt: 12,
    lengthFt: 14,
    pieces: [],
  };
  rooms.push(newRoom);
  return newRoom;
}

function switchRoom(id) {
  room = rooms.find(function (r) {
    return r.id === id;
  });
  placedPieces = room.pieces;
  selectedId = null;
  widthInput.value = room.widthFt;
  lengthInput.value = room.lengthFt;
  widthInput.parentElement.classList.remove("invalid");
  lengthInput.parentElement.classList.remove("invalid");
  roomError.textContent = "";
  renderRoom();
  renderPieces();
  renderSelectionBar();
  renderTabs();
}

function addRoom() {
  const newRoom = createRoom("Room " + (rooms.length + 1));
  switchRoom(newRoom.id);
}

function deleteRoom(id) {
  if (rooms.length === 1) {
    return;
  }
  const index = rooms.findIndex(function (r) {
    return r.id === id;
  });
  const target = rooms[index];
  if (target.pieces.length > 0 && !confirm("Delete " + target.name + " and its furniture?")) {
    return;
  }
  rooms.splice(index, 1);
  if (target === room) {
    switchRoom(rooms[Math.max(0, index - 1)].id);
  } else {
    renderTabs();
  }
}

// double-click a tab to rename it
function startRename(tab, target) {
  const input = document.createElement("input");
  input.className = "tab-rename";
  input.value = target.name;
  input.maxLength = 30;
  tab.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  function finish(save) {
    if (done) {
      return;
    }
    done = true;
    const name = input.value.trim();
    if (save && name) {
      target.name = name;
    }
    renderTabs();
    renderRoom();
  }
  input.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      finish(true);
    } else if (event.key === "Escape") {
      finish(false);
    }
  });
  input.addEventListener("blur", function () {
    finish(true);
  });
}

function renderTabs() {
  roomTabs.innerHTML = "";

  rooms.forEach(function (r) {
    const tab = document.createElement("div");
    tab.className = "room-tab";
    if (r === room) {
      tab.classList.add("active");
    }
    tab.title = "Double-click to rename";

    const label = document.createElement("span");
    label.textContent = r.name;
    tab.appendChild(label);

    if (rooms.length > 1) {
      const close = document.createElement("button");
      close.type = "button";
      close.className = "tab-close";
      close.textContent = "×";
      close.setAttribute("aria-label", "Delete " + r.name);
      close.addEventListener("click", function (event) {
        event.stopPropagation();
        deleteRoom(r.id);
      });
      tab.appendChild(close);
    }

    tab.addEventListener("click", function () {
      if (r !== room) {
        switchRoom(r.id);
      }
    });
    tab.addEventListener("dblclick", function () {
      startRename(tab, r);
    });
    roomTabs.appendChild(tab);
  });

  const addButton = document.createElement("button");
  addButton.type = "button";
  addButton.className = "room-tab-add";
  addButton.textContent = "+ New room";
  addButton.addEventListener("click", addRoom);
  roomTabs.appendChild(addButton);
  saveLayout();
}

function currentLayout() {
  return { rooms: rooms, currentRoomId: room ? room.id : null };
}

function saveLayout() {
  if (room) {
    saveToBrowser(currentLayout());
  }
}

// replaces all rooms with a saved layout
function applyLayout(layout) {
  rooms.length = 0;
  layout.rooms.forEach(function (r) {
    rooms.push(r);
  });

  // keep ids unique so new rooms/pieces don't clash with loaded ones
  let maxPieceId = 0;
  rooms.forEach(function (r, index) {
    r.id = index + 1;
    r.pieces.forEach(function (p) {
      maxPieceId = Math.max(maxPieceId, p.id);
    });
  });
  rooms.forEach(function (r) {
    r.pieces.forEach(function (p) {
      if (!p.id) {
        p.id = ++maxPieceId;
      }
    });
  });
  nextRoomId = rooms.length + 1;
  nextPieceId = maxPieceId + 1;

  const current = Math.min(Math.max(Number(layout.currentRoomIndex) || 0, 0), rooms.length - 1);
  switchRoom(rooms[current].id);
}

function exportLayout() {
  const layout = currentLayout();
  layout.currentRoomIndex = rooms.indexOf(room);
  downloadJSON(layout, "room-layout.json");
}

function importLayout(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) {
    return;
  }
  const reader = new FileReader();
  reader.onload = function () {
    let layout = null;
    try {
      layout = cleanLayout(JSON.parse(reader.result));
    } catch (error) {
      layout = null;
    }
    if (!layout) {
      alert("That file isn't a room layout.");
      return;
    }
    layout.currentRoomIndex = 0;
    applyLayout(layout);
  };
  reader.readAsText(file);
}

roomForm.addEventListener("submit", handleRoomSubmit);
clearRoomButton.addEventListener("click", clearRoom);
selWidth.addEventListener("input", handleSelectedResize);
selLength.addEventListener("input", handleSelectedResize);
document.getElementById("sel-rotate").addEventListener("click", rotateSelected);
document.getElementById("sel-duplicate").addEventListener("click", duplicateSelected);
document.getElementById("sel-delete").addEventListener("click", deleteSelected);
document.addEventListener("keydown", handleKeyDown);
roomEl.addEventListener("pointerdown", handlePointerDown);
roomEl.addEventListener("pointermove", handlePointerMove);
roomEl.addEventListener("pointerup", handlePointerUp);
roomEl.addEventListener("pointercancel", handlePointerUp);
document.addEventListener("pointermove", handlePanelDragMove);
document.addEventListener("pointerup", handlePanelDragEnd);
document.addEventListener("pointercancel", handlePanelDragEnd);
document.getElementById("export-layout").addEventListener("click", exportLayout);
document.getElementById("import-layout").addEventListener("click", function () {
  document.getElementById("import-file").click();
});
document.getElementById("import-file").addEventListener("change", importLayout);

renderFurnitureList();

const saved = loadFromBrowser();
if (saved) {
  saved.currentRoomIndex = Math.max(0, saved.rooms.findIndex(function (r) {
    return r.id === saved.currentRoomId;
  }));
  applyLayout(saved);
} else {
  switchRoom(createRoom("Living Room").id);
}
