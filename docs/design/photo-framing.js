const byId = id => document.getElementById(id);
const centered = () => ({shape: 'original', zoom: 1, x: .5, y: .5, thumbX: .5, thumbY: .5});
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const source = new Image();
let saved = centered();
let frame = {...saved};
let target = 'detail';
const pointers = new Map();
const canvas = byId('editor');

function cropInside(parent, aspect, zoom, x, y) {
  const width = Math.min(parent.width, parent.height * aspect) / zoom;
  const height = width / aspect;
  return {x: parent.x + (parent.width - width) * x, y: parent.y + (parent.height - height) * y, width, height};
}

function rectangles() {
  const original = {x: 0, y: 0, width: source.naturalWidth, height: source.naturalHeight};
  const ratios = {original: original.width / original.height, square: 1, wide: 1.8, portrait: .8};
  const detail = cropInside(original, ratios[frame.shape], frame.zoom, frame.x, frame.y);
  const thumb = cropInside(detail, 1, 1, frame.thumbX, frame.thumbY);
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
  const isThumb = target === 'thumb';
  const rect = isThumb ? thumb : detail;
  const parent = isThumb ? detail : original;
  paint(canvas, rect, 900);
  paint(byId('detail'), detail, 900);
  paint(byId('thumb'), thumb, 160);
  canvas.style.setProperty('--draw-width', Math.min(560, 350 * rect.width / rect.height) + 'px');
  byId('shape-control').hidden = isThumb;
  byId('zoom-control').hidden = isThumb;
  byId('shape').value = frame.shape;
  byId('zoom').value = frame.zoom;
  byId('x').value = Math.round((isThumb ? frame.thumbX : frame.x) * 100);
  byId('y').value = Math.round((isThumb ? frame.thumbY : frame.y) * 100);
  byId('x').disabled = parent.width - rect.width < .5;
  byId('y').disabled = parent.height - rect.height < .5;
  for (const name of ['x','y','zoom']) {
    document.querySelector('output[for="'+name+'"]').value = byId(name).value + (name==='zoom'?'×':'%');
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

const distance = points => Math.hypot(points[0].x-points[1].x, points[0].y-points[1].y);
canvas.onpointerdown = event => {
  if (!source.naturalWidth || pointers.size >= 2) return;
  canvas.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, {x:event.clientX, y:event.clientY});
};
canvas.onpointermove = event => {
  const old = pointers.get(event.pointerId);
  if (!old) return;
  const before = [...pointers.values()];
  pointers.set(event.pointerId, {x:event.clientX, y:event.clientY});
  const after = [...pointers.values()];
  if (after.length === 1) pan(event.clientX-old.x, event.clientY-old.y);
  else if (target === 'detail' && distance(before) > 1) {
    frame.zoom = clamp(frame.zoom * distance(after) / distance(before), 1, 3);
    pan((event.clientX-old.x)/2, (event.clientY-old.y)/2);
  }
  byId('feedback').textContent = '';
  render();
};
const endPointer = event => pointers.delete(event.pointerId);
canvas.onpointerup = endPointer;
canvas.onpointercancel = endPointer;
canvas.onlostpointercapture = endPointer;
for (const button of document.querySelectorAll('[data-target]')) {
  button.onclick = () => { target = button.dataset.target; render(); };
}
for (const name of ['shape','zoom','x','y']) {
  byId(name).oninput = event => {
    const value = event.target.value;
    if (name === 'shape') frame.shape = value;
    else if (name === 'zoom') frame.zoom = Number(value);
    else frame[target === 'thumb' ? (name === 'x' ? 'thumbX' : 'thumbY') : name] = Number(value)/100;
    byId('feedback').textContent = '';
    render();
  };
}
byId('reset').onclick = () => { frame = centered(); target = 'detail'; byId('feedback').textContent = 'Centered both frames.'; render(); };
byId('apply').onclick = () => { saved = {...frame}; byId('feedback').textContent = 'Round photo and feed thumbnail saved to this sample draft.'; };
byId('cancel').onclick = () => { frame = {...saved}; byId('feedback').textContent = 'Restored the last saved framing.'; render(); };
function useAppearance(dark) {
  document.documentElement.dataset.mode = dark ? 'dark' : 'light';
  byId('appearance').setAttribute('aria-pressed', String(dark));
}
useAppearance(matchMedia('(prefers-color-scheme: dark)').matches);
byId('appearance').onclick = () => useAppearance(document.documentElement.dataset.mode !== 'dark');
source.onload = render;
source.onerror = () => { byId('feedback').textContent = 'The sample photo could not be opened. Keep the assets folder beside this page.'; };
source.src = 'assets/karaoke.webp';
