const GRID = 256;
const STEPS_PER_FRAME = 16;
const SCALE = 2;

// Presets
const PRESETS = [
  { name: 'Coral',   feed: 0.0545, kill: 0.0620 },
  { name: 'Mitosis', feed: 0.0367, kill: 0.0649 },
  { name: 'Maze',    feed: 0.0290, kill: 0.0570 },
  { name: 'Holes',   feed: 0.0390, kill: 0.0580 },
];

// Palettes
const PALETTES = [
  { name: 'Mono',  colors: ['#000000', '#3a3a3a', '#a8a8a8', '#ffffff'] },
  { name: 'Ocean', colors: ['#04121f', '#0b3d5c', '#2fa4c9', '#e6fbff'] },
  { name: 'Ember', colors: ['#120404', '#6b1010', '#e2591a', '#ffe7a3'] },
  { name: 'Moss',  colors: ['#0a0f08', '#2c4a1e', '#8fb83a', '#f2f7d9'] },
];

// Brush
const BRUSH_RADIUS = 6;

// Shaders
const computeShader = /* wgsl */ `
  const GRID = ${GRID}u;
  const DA = 1.0;
  const DB = 0.5;

  struct Params {
    feed: f32,
    kill: f32,
    brushFrom: vec2f,
    brushTo: vec2f,
    radius: f32,
    drawing: f32,
  };

  @group(0) @binding(0) var<storage, read> src: array<vec2f>;
  @group(0) @binding(1) var<storage, read_write> dst: array<vec2f>;
  @group(0) @binding(2) var<uniform> params: Params;

  fn cell(x: i32, y: i32) -> vec2f {
    let g = i32(GRID);
    let wx = (x + g) % g;
    let wy = (y + g) % g;
    return src[u32(wy) * GRID + u32(wx)];
  }

  fn distanceToSegment(p: vec2f, a: vec2f, b: vec2f) -> f32 {
    let ab = b - a;
    let t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    return distance(p, a + ab * t);
  }

  @compute @workgroup_size(8, 8)
  fn simulate(@builtin(global_invocation_id) id: vec3u) {
    let x = i32(id.x);
    let y = i32(id.y);
    let c = cell(x, y);

    let lap =
        (cell(x - 1, y) + cell(x + 1, y) + cell(x, y - 1) + cell(x, y + 1)) * 0.2
      + (cell(x - 1, y - 1) + cell(x + 1, y - 1) + cell(x - 1, y + 1) + cell(x + 1, y + 1)) * 0.05
      - c;

    let a = c.x;
    let b = c.y;
    let reaction = a * b * b;
    let na = a + DA * lap.x - reaction + params.feed * (1.0 - a);
    var nb = b + DB * lap.y + reaction - (params.kill + params.feed) * b;

    let p = vec2f(id.xy) + 0.5;
    if (params.drawing > 0.5 && distanceToSegment(p, params.brushFrom, params.brushTo) < params.radius) {
      nb = 1.0;
    }

    dst[id.y * GRID + id.x] = clamp(vec2f(na, nb), vec2f(0), vec2f(1));
  }
`;

const renderShader = /* wgsl */ `
  const GRID = ${GRID}u;
  const SCALE = ${SCALE}.0;

  struct Palette {
    colors: array<vec4f, 4>,
  };

  @group(0) @binding(0) var<storage, read> cells: array<vec2f>;
  @group(0) @binding(1) var<uniform> palette: Palette;

  @vertex
  fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    var pos = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
    return vec4f(pos[i], 0, 1);
  }

  fn valueAt(x: i32, y: i32) -> f32 {
    let g = i32(GRID);
    let c = cells[u32((y + g) % g) * GRID + u32((x + g) % g)];
    return 1.0 - clamp(c.x - c.y, 0.0, 1.0);
  }

  @fragment
  fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
    let p = pos.xy / SCALE - 0.5;
    let i = vec2i(floor(p));
    let f = fract(p);
    let v = mix(
      mix(valueAt(i.x, i.y),     valueAt(i.x + 1, i.y),     f.x),
      mix(valueAt(i.x, i.y + 1), valueAt(i.x + 1, i.y + 1), f.x),
      f.y,
    );

    let t = clamp(v, 0.0, 1.0) * 3.0;
    let k = u32(min(floor(t), 2.0));
    let color = mix(palette.colors[k], palette.colors[k + 1], t - f32(k));
    return vec4f(color.rgb, 1);
  }
`;

const createInitialCells = () => {
  const cells = new Float32Array(GRID * GRID * 2);
  for (let i = 0; i < GRID * GRID; i++) {
    cells[i * 2] = 1;
  }
  for (let n = 0; n < 12; n++) {
    const cx = Math.floor(Math.random() * GRID);
    const cy = Math.floor(Math.random() * GRID);
    for (let y = cy - 4; y < cy + 4; y++) {
      for (let x = cx - 4; x < cx + 4; x++) {
        const i = ((y + GRID) % GRID) * GRID + ((x + GRID) % GRID);
        cells[i * 2 + 1] = 1;
      }
    }
  }
  return cells;
};

const hexToRgba = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).concat(1);

const showError = (view, message) => {
  const p = document.createElement('p');
  p.className = 'error';
  p.textContent = message;
  view.appendChild(p);
};

const main = async () => {
  const view = document.querySelector('.view');

  // Device
  if (!navigator.gpu) {
    showError(view, 'WebGPU is not available in this environment.');
    return;
  }
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    showError(view, 'No GPU that supports WebGPU was found.');
    return;
  }
  const device = await adapter.requestDevice();

  // Canvas
  const canvas = document.createElement('canvas');
  canvas.width = GRID * SCALE;
  canvas.height = GRID * SCALE;
  view.appendChild(canvas);
  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });

  // Buffers
  const cellBuffers = [0, 1].map(() => device.createBuffer({
    size: GRID * GRID * 2 * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  }));
  const reset = () => {
    const cells = createInitialCells();
    cellBuffers.forEach((buffer) => device.queue.writeBuffer(buffer, 0, cells));
  };
  reset();

  // Uniforms
  const params = new Float32Array(8);
  const paramsBuffer = device.createBuffer({
    size: params.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const paletteBuffer = device.createBuffer({
    size: 4 * 4 * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const setPalette = (palette) => {
    device.queue.writeBuffer(paletteBuffer, 0, new Float32Array(palette.colors.flatMap(hexToRgba)));
  };

  // Compute pipeline
  const computePipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: computeShader }), entryPoint: 'simulate' },
  });
  const computeBindGroups = [0, 1].map((i) => device.createBindGroup({
    layout: computePipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: cellBuffers[i] } },
      { binding: 1, resource: { buffer: cellBuffers[1 - i] } },
      { binding: 2, resource: { buffer: paramsBuffer } },
    ],
  }));

  // Render pipeline
  const renderModule = device.createShaderModule({ code: renderShader });
  const renderPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module: renderModule, entryPoint: 'vs' },
    fragment: { module: renderModule, entryPoint: 'fs', targets: [{ format }] },
  });
  const renderBindGroups = [0, 1].map((i) => device.createBindGroup({
    layout: renderPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: cellBuffers[i] } },
      { binding: 1, resource: { buffer: paletteBuffer } },
    ],
  }));

  // Pointer
  const brush = { drawing: false, from: [0, 0], to: [0, 0] };
  const toGrid = (event) => {
    const rect = canvas.getBoundingClientRect();
    return [
      (event.clientX - rect.left) / rect.width * GRID,
      (event.clientY - rect.top) / rect.height * GRID,
    ];
  };
  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    brush.drawing = true;
    brush.from = brush.to = toGrid(event);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (brush.drawing) {
      brush.to = toGrid(event);
    }
  });
  canvas.addEventListener('pointerup', () => {
    brush.drawing = false;
  });
  canvas.addEventListener('pointercancel', () => {
    brush.drawing = false;
  });

  // Save
  let saveRequested = false;
  const save = () => {
    canvas.toBlob((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'reaction-diffusion.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, 'image/png');
  };

  // Frame
  let preset = PRESETS[0];
  let feed = preset.feed;
  let kill = preset.kill;
  let current = 0;
  const frame = () => {
    feed += (preset.feed - feed) * 0.05;
    kill += (preset.kill - kill) * 0.05;
    params.set([
      feed,
      kill,
      ...brush.from,
      ...brush.to,
      BRUSH_RADIUS,
      brush.drawing ? 1 : 0,
    ]);
    device.queue.writeBuffer(paramsBuffer, 0, params);
    brush.from = brush.to;

    const encoder = device.createCommandEncoder();

    const computePass = encoder.beginComputePass();
    computePass.setPipeline(computePipeline);
    for (let i = 0; i < STEPS_PER_FRAME; i++) {
      computePass.setBindGroup(0, computeBindGroups[current]);
      computePass.dispatchWorkgroups(GRID / 8, GRID / 8);
      current = 1 - current;
    }
    computePass.end();

    const renderPass = encoder.beginRenderPass({
      colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    renderPass.setPipeline(renderPipeline);
    renderPass.setBindGroup(0, renderBindGroups[current]);
    renderPass.draw(3);
    renderPass.end();

    device.queue.submit([encoder.finish()]);

    if (saveRequested) {
      saveRequested = false;
      save();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // Buttons
  const [presetRow, paletteRow] = document.querySelectorAll('.command');
  const addToggleButtons = (row, items, initial, onSelect) => {
    const buttons = items.map((item) => {
      const button = document.createElement('button');
      button.textContent = item.name;
      button.setAttribute('aria-pressed', String(item === initial));
      button.addEventListener('click', () => {
        onSelect(item);
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i] === item)));
      });
      row.appendChild(button);
      return button;
    });
    onSelect(initial);
  };
  const addButton = (row, text, onClick) => {
    const button = document.createElement('button');
    button.textContent = text;
    button.addEventListener('click', onClick);
    row.appendChild(button);
  };

  addToggleButtons(presetRow, PRESETS, PRESETS[0], (p) => { preset = p; });
  addButton(presetRow, 'Reset', reset);
  addToggleButtons(paletteRow, PALETTES, PALETTES[1], setPalette);
  addButton(paletteRow, 'Save', () => { saveRequested = true; });
};

main();
