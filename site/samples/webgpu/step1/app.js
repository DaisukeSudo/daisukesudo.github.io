const GRID = 256;

// Shader
const renderShader = /* wgsl */ `
  const GRID = ${GRID}u;

  @group(0) @binding(0) var<storage, read> cells: array<vec2f>;

  @vertex
  fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    var pos = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
    return vec4f(pos[i], 0, 1);
  }

  @fragment
  fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
    let xy = vec2u(pos.xy);
    let c = cells[xy.y * GRID + xy.x];
    let v = 1.0 - clamp(c.x - c.y, 0.0, 1.0);
    return vec4f(v, v, v, 1);
  }
`;

// Initial state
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
  canvas.width = GRID;
  canvas.height = GRID;
  view.appendChild(canvas);
  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });

  // Buffer
  const cells = createInitialCells();
  const cellBuffer = device.createBuffer({
    size: cells.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(cellBuffer, 0, cells);

  // Pipeline
  const module = device.createShaderModule({ code: renderShader });
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format }] },
  });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: cellBuffer } }],
  });

  // Draw
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [{
      view: context.getCurrentTexture().createView(),
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
      loadOp: 'clear',
      storeOp: 'store',
    }],
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.draw(3);
  pass.end();
  device.queue.submit([encoder.finish()]);
};

main();
