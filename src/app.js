// sizes are stored in feet and converted to px when drawn
const PIXELS_PER_FOOT = 40;
const MIN_ROOM_FEET = 4;
const MAX_ROOM_FEET = 60;
const MIN_PIECE_FEET = 0.5;
const MAX_PIECE_FEET = 30;
const MIN_DEPTH_FEET = 1;
const MAX_DEPTH_FEET = 6;
const SNAP_FEET = 0.5;
const CUSTOM = "custom";
const SVG_NS = "http://www.w3.org/2000/svg";

// each room keeps its own size and furniture
const rooms = [];
let nextRoomId = 1;
let room = null;

// pieces in the current room. x, y are the top-left corner in feet
let placedPieces = [];
let nextPieceId = 1;
let selectedId = null;

let units = "ft";

// what's picked in the panel for each furniture type
const choices = {};
FURNITURE_CATALOG.forEach(function (item) {
  const first = item.sizes[0];
  choices[item.type] = {
    sizeIndex: 0,
    width: first.width,
    length: first.length,
    chaise: Boolean(first.chaise),
    depthIndex: 0,
    depth: item.depths ? item.depths[0] : 0,
    round: false,
  };
});

let drag = null;
let panelDrag = null;

const roomEl = document.getElementById("room");
const roomTabs = document.getElementById("room-tabs");
const furnitureList = document.getElementById("furniture-list");
const roomWidthInput = document.getElementById("room-width");
const roomLengthInput = document.getElementById("room-length");
const clearRoomButton = document.getElementById("clear-room");
const selection = document.getElementById("selection");
const selName = document.getElementById("sel-name");
const selWidth = document.getElementById("sel-width");
const selLength = document.getElementById("sel-length");
const selDepthField = document.getElementById("sel-depth-field");
const selDepth = document.getElementById("sel-depth");
const selFlip = document.getElementById("sel-flip");
const unitButtons = document.querySelectorAll(".unit-toggle button");

// ----- units -----

function toUnits(feet) {
  return units === "in" ? Math.round(feet * 120) / 10 : Math.round(feet * 100) / 100;
}

function fromUnits(value) {
  return units === "in" ? value / 12 : value;
}

// 6.75 -> 6′ 9″ in feet mode, 81″ in inches mode
function formatLength(feet) {
  const totalInches = Math.round(feet * 12);
  if (units === "in") {
    return totalInches + "″";
  }
  const ft = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  if (inches === 0) {
    return ft + "′";
  }
  return ft > 0 ? ft + "′ " + inches + "″" : inches + "″";
}

function formatSize(width, length) {
  return formatLength(width) + " × " + formatLength(length);
}

function setInput(input, feet) {
  input.step = units === "in" ? "1" : "0.25";
  input.value = toUnits(feet);
  input.classList.remove("invalid");
}

// returns feet, or null if the value is out of range (and marks it red)
function readInput(input, min, max) {
  const value = parseFloat(input.value);
  const feet = fromUnits(value);
  const valid = !Number.isNaN(value) && feet >= min - 0.001 && feet <= max + 0.001;
  input.classList.toggle("invalid", !valid);
  return valid ? feet : null;
}

function setUnits(newUnits) {
  units = newUnits;
  unitButtons.forEach(function (button) {
    button.classList.toggle("active", button.dataset.units === units);
  });
  setInput(roomWidthInput, room.widthFt);
  setInput(roomLengthInput, room.lengthFt);
  renderFurnitureList();
  renderPieces();
  renderSelection();
}

// ----- shapes -----

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function snap(feet) {
  return Math.round(feet / SNAP_FEET) * SNAP_FEET;
}

// width/length before rotation
function baseSize(piece) {
  return piece.rotation % 2 === 1
    ? { w: piece.length, l: piece.width }
    : { w: piece.width, l: piece.length };
}

// turns a list of rects 90° clockwise inside a w × h frame, `times` times
function rotateRects(rects, w, h, times) {
  for (let i = 0; i < times; i++) {
    rects = rects.map(function (r) {
      return { x: h - (r.y + r.h), y: r.x, w: r.h, h: r.w };
    });
    const old = w;
    w = h;
    h = old;
  }
  return rects;
}

// L couch outline: back along the top, chaise down the right side (or left if flipped)
function lPoints(piece) {
  const base = baseSize(piece);
  const d = Math.min(piece.depth, base.w, base.l);
  let points = [[0, 0], [base.w, 0], [base.w, base.l], [base.w - d, base.l], [base.w - d, d], [0, d]];
  if (piece.flipped) {
    points = points.map(function (p) {
      return [base.w - p[0], p[1]];
    });
  }
  let w = base.w;
  let h = base.l;
  for (let i = 0; i < piece.rotation; i++) {
    points = points.map(function (p) {
      return [h - p[1], p[0]];
    });
    const old = w;
    w = h;
    h = old;
  }
  return points;
}

// rectangles that cover the shape, relative to its top-left (used for overlaps and labels)
function localRects(piece) {
  if (piece.shape === "L") {
    const base = baseSize(piece);
    const d = Math.min(piece.depth, base.w, base.l);
    let rects = [
      { x: 0, y: 0, w: base.w, h: d },
      { x: base.w - d, y: 0, w: d, h: base.l },
    ];
    if (piece.flipped) {
      rects = rects.map(function (r) {
        return { x: base.w - r.x - r.w, y: r.y, w: r.w, h: r.h };
      });
    }
    return rotateRects(rects, base.w, base.l, piece.rotation);
  }
  if (piece.shape === "ellipse") {
    const w = piece.width;
    const l = piece.length;
    return [
      { x: w * 0.065, y: l * 0.25, w: w * 0.87, h: l * 0.5 },
      { x: w * 0.25, y: l * 0.065, w: w * 0.5, h: l * 0.87 },
    ];
  }
  return [{ x: 0, y: 0, w: piece.width, h: piece.length }];
}

function buildShapeSVG(piece, scale, withOverlay) {
  const w = piece.width * scale;
  const h = piece.length * scale;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "piece-svg");
  svg.setAttribute("width", w);
  svg.setAttribute("height", h);
  svg.setAttribute("viewBox", "0 0 " + w + " " + h);

  function shapeEl(className) {
    let el;
    if (piece.shape === "ellipse") {
      el = document.createElementNS(SVG_NS, "ellipse");
      el.setAttribute("cx", w / 2);
      el.setAttribute("cy", h / 2);
      el.setAttribute("rx", w / 2);
      el.setAttribute("ry", h / 2);
    } else if (piece.shape === "L") {
      el = document.createElementNS(SVG_NS, "polygon");
      el.setAttribute("points", lPoints(piece).map(function (p) {
        return p[0] * scale + "," + p[1] * scale;
      }).join(" "));
    } else {
      el = document.createElementNS(SVG_NS, "rect");
      el.setAttribute("width", w);
      el.setAttribute("height", h);
      el.setAttribute("rx", Math.min(3, w / 4));
    }
    el.setAttribute("class", className);
    return el;
  }

  const shape = shapeEl("shape");
  shape.setAttribute("fill", piece.color);
  svg.appendChild(shape);
  if (withOverlay) {
    svg.appendChild(shapeEl("shape-overlay"));
  }
  return svg;
}

// the footprint a panel choice turns into
function choiceShape(item, choice) {
  if (item.couch) {
    if (choice.chaise) {
      return {
        shape: "L",
        width: choice.width,
        length: Math.max(choice.length, choice.depth + 0.5),
        depth: choice.depth,
      };
    }
    return { shape: "rect", width: choice.width, length: choice.depth, depth: choice.depth };
  }
  if (item.roundable && choice.round) {
    return { shape: "ellipse", width: choice.width, length: choice.length, depth: 0 };
  }
  return { shape: "rect", width: choice.width, length: choice.length, depth: 0 };
}

// ----- room + pieces -----

function feetToPixels(feet) {
  return feet * PIXELS_PER_FOOT;
}

function renderRoom() {
  roomEl.style.width = feetToPixels(room.widthFt) + "px";
  roomEl.style.height = feetToPixels(room.lengthFt) + "px";
  saveLayout();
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

function findItem(type) {
  return FURNITURE_CATALOG.find(function (entry) {
    return entry.type === type;
  });
}

function addPiece(type, dropCenter) {
  const item = findItem(type);
  const footprint = choiceShape(item, choices[type]);

  const piece = {
    id: nextPieceId++,
    type: item.type,
    name: item.name,
    color: item.color,
    layer: item.layer || "furniture",
    shape: footprint.shape,
    width: footprint.width,
    length: footprint.length,
    depth: footprint.depth,
    rotation: 0,
    flipped: false,
    x: 0,
    y: 0,
  };

  const center = dropCenter || { x: room.widthFt / 2, y: room.lengthFt / 2 };
  piece.x = snap(center.x - piece.width / 2);
  piece.y = snap(center.y - piece.length / 2);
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

function rectsOverlap(a, b) {
  const e = 0.001;
  return a.x < b.x + b.w - e && b.x < a.x + a.w - e && a.y < b.y + b.h - e && b.y < a.y + a.h - e;
}

// touching edges is fine, rugs don't count
function piecesOverlap(a, b) {
  if (a.layer === "floor" || b.layer === "floor") {
    return false;
  }
  const aRects = localRects(a);
  const bRects = localRects(b);
  return aRects.some(function (ra) {
    return bRects.some(function (rb) {
      return rectsOverlap(
        { x: a.x + ra.x, y: a.y + ra.y, w: ra.w, h: ra.h },
        { x: b.x + rb.x, y: b.y + rb.y, w: rb.w, h: rb.h }
      );
    });
  });
}

function updateOverlaps() {
  const ids = new Set();
  for (let i = 0; i < placedPieces.length; i++) {
    for (let j = i + 1; j < placedPieces.length; j++) {
      if (piecesOverlap(placedPieces[i], placedPieces[j])) {
        ids.add(placedPieces[i].id);
        ids.add(placedPieces[j].id);
      }
    }
  }
  roomEl.querySelectorAll(".piece").forEach(function (el) {
    el.classList.toggle("overlap", ids.has(Number(el.dataset.id)));
  });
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
    el.appendChild(buildShapeSVG(piece, PIXELS_PER_FOOT, true));

    // label goes in the middle of the main part (the back of an L couch)
    const anchor = localRects(piece)[0];
    const label = document.createElement("div");
    label.className = "piece-label";
    label.style.left = feetToPixels(anchor.x + anchor.w / 2) + "px";
    label.style.top = feetToPixels(anchor.y + anchor.h / 2) + "px";
    label.style.maxWidth = feetToPixels(anchor.w) + "px";
    if (Math.min(feetToPixels(anchor.w), feetToPixels(anchor.h)) < 50) {
      label.classList.add("compact");
    }

    const name = document.createElement("span");
    name.className = "piece-name";
    name.textContent = piece.name;
    const size = document.createElement("span");
    size.className = "piece-size";
    size.textContent = formatSize(piece.width, piece.length);
    label.append(name, size);

    el.appendChild(label);
    roomEl.appendChild(el);
  });

  clearRoomButton.disabled = placedPieces.length === 0;
  roomEl.classList.toggle("empty", placedPieces.length === 0);
  updateOverlaps();
  saveLayout();
}

// ----- selected piece -----

function getSelected() {
  return placedPieces.find(function (p) {
    return p.id === selectedId;
  });
}

function selectPiece(id) {
  selectedId = id;
  renderPieces();
  renderSelection();
}

function renderSelection() {
  const piece = getSelected();
  selection.hidden = !piece;
  if (!piece) {
    return;
  }
  selName.textContent = piece.name;
  setInput(selWidth, piece.width);
  setInput(selLength, piece.length);
  const isL = piece.shape === "L";
  selDepthField.hidden = !isL;
  selFlip.hidden = !isL;
  if (isL) {
    setInput(selDepth, piece.depth);
  }
}

function handleSelectedResize() {
  const piece = getSelected();
  const width = readInput(selWidth, MIN_PIECE_FEET, MAX_PIECE_FEET);
  const length = readInput(selLength, MIN_PIECE_FEET, MAX_PIECE_FEET);
  if (!piece || width === null || length === null) {
    return;
  }
  if (piece.shape === "L") {
    const depth = readInput(selDepth, MIN_DEPTH_FEET, MAX_DEPTH_FEET);
    if (depth === null) {
      return;
    }
    piece.depth = depth;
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
  piece.rotation = (piece.rotation + 1) % 4;
  piece.x = snap(centerX - piece.width / 2);
  piece.y = snap(centerY - piece.length / 2);
  keepInsideRoom(piece);
  renderPieces();
  renderSelection();
}

function flipSelected() {
  const piece = getSelected();
  if (piece && piece.shape === "L") {
    piece.flipped = !piece.flipped;
    renderPieces();
  }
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

function handleKeyDown(event) {
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName);
  if (typing || selectedId === null) {
    return;
  }
  const step = event.shiftKey ? 1 : SNAP_FEET;
  const moves = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    deleteSelected();
  } else if (event.key === "Escape") {
    selectPiece(null);
  } else if (event.key === "r" || event.key === "R") {
    rotateSelected();
  } else if (moves[event.key]) {
    event.preventDefault();
    nudgeSelected(moves[event.key][0], moves[event.key][1]);
  }
}

// ----- dragging pieces inside the room -----

function pointerToFeet(event) {
  const rect = roomEl.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / PIXELS_PER_FOOT,
    y: (event.clientY - rect.top) / PIXELS_PER_FOOT,
  };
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
    renderSelection();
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
  roomEl.setPointerCapture(event.pointerId);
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
  updateOverlaps();
}

function handlePointerUp() {
  if (!drag) {
    return;
  }
  drag.el.classList.remove("dragging");
  drag = null;
  saveLayout();
}

// ----- dragging new pieces from the panel -----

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
  const footprint = choiceShape(item, choices[item.type]);
  footprint.color = item.color;
  footprint.rotation = 0;
  footprint.flipped = false;

  const ghost = document.createElement("div");
  ghost.className = "drag-ghost";
  ghost.appendChild(buildShapeSVG(footprint, PIXELS_PER_FOOT, false));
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

function handleRoomInput() {
  const width = readInput(roomWidthInput, MIN_ROOM_FEET, MAX_ROOM_FEET);
  const length = readInput(roomLengthInput, MIN_ROOM_FEET, MAX_ROOM_FEET);
  if (width === null || length === null) {
    return;
  }
  room.widthFt = width;
  room.lengthFt = length;
  placedPieces.forEach(keepInsideRoom);
  renderRoom();
  renderPieces();
}

// ----- furniture panel -----

function makeLengthField(labelText) {
  const label = document.createElement("label");
  label.className = "custom-field";
  label.textContent = labelText + " ";
  const input = document.createElement("input");
  input.type = "number";
  const unit = document.createElement("span");
  unit.textContent = units;
  label.append(input, unit);
  return { label: label, input: input };
}

function makeSelect(className, ariaLabel) {
  const select = document.createElement("select");
  select.className = className;
  select.setAttribute("aria-label", ariaLabel);
  return select;
}

function addOption(select, value, text) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = text;
  select.appendChild(option);
}

function buildFurnitureRow(item) {
  const choice = choices[item.type];

  const li = document.createElement("li");
  li.className = "furniture-item";
  li.dataset.type = item.type;

  const header = document.createElement("div");
  header.className = "furniture-header drag-handle";
  header.title = "Drag into the room";

  const swatchBox = document.createElement("div");
  swatchBox.className = "swatch-box";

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
  header.addEventListener("pointerdown", function (event) {
    if (!event.target.closest("button")) {
      startPanelDrag(item, event);
    }
  });

  const sizeSelect = makeSelect("size-select", item.name + " size");
  const custom = document.createElement("div");
  custom.className = "custom-size";
  const widthField = makeLengthField("W");
  const lengthField = makeLengthField("L");
  custom.append(widthField.label, lengthField.label);
  li.append(header, sizeSelect, custom);

  let chaiseBox = null;
  let depthSelect = null;
  let depthField = null;
  if (item.couch) {
    const options = document.createElement("div");
    options.className = "row-options";
    const chaiseLabel = document.createElement("label");
    chaiseLabel.className = "check";
    chaiseBox = document.createElement("input");
    chaiseBox.type = "checkbox";
    chaiseLabel.append(chaiseBox, " Chaise");
    depthSelect = makeSelect("size-select depth-select", "Seat depth");
    options.append(chaiseLabel, depthSelect);
    depthField = makeLengthField("Depth");
    depthField.label.classList.add("depth-field");
    li.append(options, depthField.label);
  }

  let shapeButtons = null;
  if (item.roundable) {
    const toggle = document.createElement("div");
    toggle.className = "segmented";
    shapeButtons = ["Rectangle", "Round"].map(function (text, i) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = text;
      button.addEventListener("click", function () {
        choice.round = i === 1;
        refresh();
      });
      toggle.appendChild(button);
      return button;
    });
    li.appendChild(toggle);
  }

  function presetText(preset) {
    if (item.couch && !choice.chaise) {
      return formatLength(preset.width);
    }
    return formatSize(preset.width, preset.length);
  }

  function fillSizeOptions() {
    sizeSelect.innerHTML = "";
    item.sizes.forEach(function (preset, i) {
      addOption(sizeSelect, i, preset.label + " (" + presetText(preset) + ")");
    });
    addOption(sizeSelect, CUSTOM, "Custom…");
    sizeSelect.value = String(choice.sizeIndex);
  }

  function fillDepthOptions() {
    depthSelect.innerHTML = "";
    item.depths.forEach(function (depth, i) {
      addOption(depthSelect, i, "Seat depth " + formatLength(depth));
    });
    addOption(depthSelect, CUSTOM, "Custom depth…");
    depthSelect.value = String(choice.depthIndex);
  }

  function refresh() {
    const footprint = choiceShape(item, choice);
    size.textContent = formatSize(footprint.width, footprint.length);

    footprint.color = item.color;
    footprint.rotation = 0;
    footprint.flipped = false;
    swatchBox.innerHTML = "";
    swatchBox.appendChild(buildShapeSVG(footprint, 36 / Math.max(footprint.width, footprint.length), false));

    custom.hidden = choice.sizeIndex !== CUSTOM;
    lengthField.label.hidden = Boolean(item.couch && !choice.chaise);
    if (item.couch) {
      depthField.label.hidden = choice.depthIndex !== CUSTOM;
    }
    if (shapeButtons) {
      shapeButtons[0].classList.toggle("active", !choice.round);
      shapeButtons[1].classList.toggle("active", choice.round);
    }
  }

  sizeSelect.addEventListener("change", function () {
    if (sizeSelect.value === CUSTOM) {
      choice.sizeIndex = CUSTOM;
      setInput(widthField.input, choice.width);
      setInput(lengthField.input, choice.length);
    } else {
      const preset = item.sizes[Number(sizeSelect.value)];
      choice.sizeIndex = Number(sizeSelect.value);
      choice.width = preset.width;
      choice.length = preset.length;
      if (item.couch) {
        choice.chaise = Boolean(preset.chaise);
        chaiseBox.checked = choice.chaise;
        fillSizeOptions();
      }
    }
    refresh();
  });

  function handleCustomSize() {
    const width = readInput(widthField.input, MIN_PIECE_FEET, MAX_PIECE_FEET);
    const length = readInput(lengthField.input, MIN_PIECE_FEET, MAX_PIECE_FEET);
    if (width !== null && (length !== null || lengthField.label.hidden)) {
      choice.width = width;
      if (length !== null) {
        choice.length = length;
      }
      refresh();
    }
  }
  widthField.input.addEventListener("input", handleCustomSize);
  lengthField.input.addEventListener("input", handleCustomSize);

  if (item.couch) {
    chaiseBox.addEventListener("change", function () {
      choice.chaise = chaiseBox.checked;
      if (choice.chaise && choice.length < choice.depth + 2) {
        choice.length = choice.depth + 2.5;
        setInput(lengthField.input, choice.length);
      }
      fillSizeOptions();
      refresh();
    });

    depthSelect.addEventListener("change", function () {
      if (depthSelect.value === CUSTOM) {
        choice.depthIndex = CUSTOM;
        setInput(depthField.input, choice.depth);
      } else {
        choice.depthIndex = Number(depthSelect.value);
        choice.depth = item.depths[choice.depthIndex];
      }
      refresh();
    });

    depthField.input.addEventListener("input", function () {
      const depth = readInput(depthField.input, MIN_DEPTH_FEET, MAX_DEPTH_FEET);
      if (depth !== null) {
        choice.depth = depth;
        refresh();
      }
    });

    chaiseBox.checked = choice.chaise;
    fillDepthOptions();
    setInput(depthField.input, choice.depth);
  }

  fillSizeOptions();
  setInput(widthField.input, choice.width);
  setInput(lengthField.input, choice.length);
  refresh();
  return li;
}

function renderFurnitureList() {
  furnitureList.innerHTML = "";
  FURNITURE_CATALOG.forEach(function (item) {
    furnitureList.appendChild(buildFurnitureRow(item));
  });
}

// ----- rooms -----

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
  setInput(roomWidthInput, room.widthFt);
  setInput(roomLengthInput, room.lengthFt);
  renderRoom();
  renderPieces();
  renderSelection();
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

// ----- saving -----

function currentLayout() {
  return { rooms: rooms, currentRoomId: room ? room.id : null, units: units };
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

  const current = clamp(Number(layout.currentRoomIndex) || 0, 0, rooms.length - 1);
  switchRoom(rooms[current].id);
  if (layout.units && layout.units !== units) {
    setUnits(layout.units);
  }
}

// ----- start -----

roomWidthInput.addEventListener("input", handleRoomInput);
roomLengthInput.addEventListener("input", handleRoomInput);
clearRoomButton.addEventListener("click", clearRoom);
selWidth.addEventListener("input", handleSelectedResize);
selLength.addEventListener("input", handleSelectedResize);
selDepth.addEventListener("input", handleSelectedResize);
document.getElementById("sel-rotate").addEventListener("click", rotateSelected);
selFlip.addEventListener("click", flipSelected);
document.getElementById("sel-duplicate").addEventListener("click", duplicateSelected);
document.getElementById("sel-delete").addEventListener("click", deleteSelected);
unitButtons.forEach(function (button) {
  button.addEventListener("click", function () {
    setUnits(button.dataset.units);
  });
});
document.addEventListener("keydown", handleKeyDown);
roomEl.addEventListener("pointerdown", handlePointerDown);
roomEl.addEventListener("pointermove", handlePointerMove);
roomEl.addEventListener("pointerup", handlePointerUp);
roomEl.addEventListener("pointercancel", handlePointerUp);
document.addEventListener("pointermove", handlePanelDragMove);
document.addEventListener("pointerup", handlePanelDragEnd);
document.addEventListener("pointercancel", handlePanelDragEnd);

renderFurnitureList();
unitButtons[0].classList.add("active");

const saved = loadFromBrowser();
if (saved) {
  saved.currentRoomIndex = Math.max(0, saved.rooms.findIndex(function (r) {
    return r.id === saved.currentRoomId;
  }));
  applyLayout(saved);
} else {
  switchRoom(createRoom("Living Room").id);
}
