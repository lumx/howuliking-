const byId = id => document.getElementById(id);
const centered = (shape = 'wide') => ({shape, zoom: 1, x: .5, y: .5, thumbX: .5, thumbY: .5});
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const source = new Image();
const saved = {round: centered(), avatar: centered('original')};
let mode = 'round';
let frame = {...saved.round};
let target = 'detail';
let drag;
const canvas = byId('editor');

function cropInside(parent, aspect, x, y, zoom = 1) {
  const width = Math.min(parent.width, parent.height * aspect) / zoom;
  const height = width / aspect;
  return {x: parent.x + (parent.width - width) * x, y: parent.y + (parent.height - height) * y, width, height};
}

function rectangles() {
  const original = {x: 0, y: 0, width: source.naturalWidth, height: source.naturalHeight};
  const ratios = {original: original.width / original.height, square: 1, wide: 1.8, portrait: .8};
  const detail = cropInside(original, ratios[frame.shape], frame.x, frame.y, frame.zoom);
  const thumb = cropInside(detail, 1, frame.thumbX, frame.thumbY);
  return {original, detail, thumb};
}

function paint(element, rect, edge) {
  const scale = Math.min(1, edge / Math.max(rect.width, rect.height));
  const width = Math.max(1, Math.round(rect.width * scale));
  const height = Math.max(1, Math.round(rect.height * scale));
  if (element.width !== width) element.width = width;
  if (element.height !== height) element.height = height;
  const ctx = element.getContext('2d');
  ctx.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, width, height);
}

function render() {
  if (!source.naturalWidth) return;
  const {original, detail, thumb} = rectangles();
  const isAvatar = mode === 'avatar';
  const isThumb = target === 'thumb';
  const rect = isThumb ? thumb : detail;
  const parent = isThumb ? detail : original;
  paint(canvas, rect, 900);
  if (isAvatar) {
    paint(byId('avatar'), thumb, 256);
  } else {
    // At the gallery's 402-point reference width, the Home image sits within 16-point gutters and a 1-point border.
    paint(byId('home'), cropInside(detail, 368 / 150, .5, .5), 900);
    paint(byId('detail'), detail, 900);
    paint(byId('thumb'), thumb, 160);
  }
  canvas.style.setProperty('--draw-width', Math.min(560, 350 * rect.width / rect.height) + 'px');
  byId('heading').textContent = isAvatar ? 'Frame your profile photo' : 'Frame your photo';
  byId('round-controls').hidden = isAvatar;
  byId('round-previews').hidden = isAvatar;
  byId('avatar-preview').hidden = !isAvatar;
  byId('apply').textContent = isAvatar ? 'Use this photo' : 'Use this frame';
  byId('shape-control').hidden = isThumb;
  byId('shape').value = frame.shape;
  const movable = parent.width - rect.width > .5 || parent.height - rect.height > .5;
  const roundHint = movable
    ? (isThumb ? 'Drag to position your square thumbnail.' : 'Drag the photo to position it.')
    : (isThumb ? 'The thumbnail uses the whole round photo.' : 'The whole photo fits. Choose another shape to reposition it.');
  byId('drag-hint').textContent = isAvatar
    ? (movable ? 'Drag the photo to position your face in the preview.' : 'The whole photo fits in the square.')
    : roundHint;
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  for (const button of document.querySelectorAll('[data-target]')) {
    button.setAttribute('aria-pressed', String(button.dataset.target === target));
  }
}

function pan(dx, dy) {
  const {original, detail, thumb} = rectangles();
  const thumbnail = target === 'thumb';
  const parent = thumbnail ? detail : original;
  const child = thumbnail ? thumb : detail;
  const bounds = canvas.getBoundingClientRect();
  const move = (key, delta, size, displayed, slack) => {
    if (slack > .5) frame[key] = clamp(frame[key] - delta * size / displayed / slack);
  };
  move(thumbnail ? 'thumbX' : 'x', dx, child.width, bounds.width, parent.width - child.width);
  move(thumbnail ? 'thumbY' : 'y', dy, child.height, bounds.height, parent.height - child.height);
}

canvas.onpointerdown = event => {
  if (!source.naturalWidth || !event.isPrimary || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
};
canvas.onpointermove = event => {
  if (drag?.id !== event.pointerId) return;
  pan(event.clientX - drag.x, event.clientY - drag.y);
  drag.x = event.clientX;
  drag.y = event.clientY;
  byId('feedback').textContent = '';
  render();
};
const endPointer = event => { if (drag?.id === event.pointerId) drag = undefined; };
canvas.onpointerup = endPointer;
canvas.onpointercancel = endPointer;
canvas.onlostpointercapture = endPointer;
canvas.onkeydown = event => {
  const step = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
  if (!step || !source.naturalWidth) return;
  event.preventDefault();
  pan(step[0] * canvas.clientWidth / 8, step[1] * canvas.clientHeight / 8);
  render();
};
for (const button of document.querySelectorAll('[data-target]')) {
  button.onclick = () => { target = button.dataset.target; render(); };
}
for (const button of document.querySelectorAll('[data-mode]')) {
  button.onclick = () => {
    if (button.dataset.mode === mode) return;
    mode = button.dataset.mode;
    frame = {...saved[mode]};
    target = mode === 'avatar' ? 'thumb' : 'detail';
    byId('feedback').textContent = '';
    render();
  };
}
byId('shape').onchange = event => {
  frame.shape = event.target.value;
  if (frame.shape === 'original') frame.zoom = 1;
  byId('feedback').textContent = '';
  render();
};
byId('reset').onclick = () => {
  frame = centered(frame.shape);
  target = mode === 'avatar' ? 'thumb' : 'detail';
  byId('feedback').textContent = 'Framing centered.';
  render();
};
byId('apply').onclick = () => {
  saved[mode] = {...frame};
  byId('feedback').textContent = mode === 'avatar' ? 'Profile photo selected.' : 'Round photo and feed thumbnail saved to this sample draft.';
};
byId('cancel').onclick = () => { frame = {...saved[mode]}; byId('feedback').textContent = 'Restored the last saved framing.'; render(); };
function useAppearance(dark) {
  document.documentElement.dataset.mode = dark ? 'dark' : 'light';
  byId('appearance').setAttribute('aria-pressed', String(dark));
}
useAppearance(matchMedia('(prefers-color-scheme: dark)').matches);
byId('appearance').onclick = () => useAppearance(document.documentElement.dataset.mode !== 'dark');
source.onload = render;
source.onerror = () => { byId('feedback').textContent = 'The sample photo could not be opened. Keep the assets folder beside this page.'; };
source.src = 'assets/karaoke.webp';
