// Tide Pool — 潮だまり
//
// 水面（波動方程式）と水底（Gray-Scott の反応拡散）を、
// 2 組のピンポンバッファで別々の compute pass として計算し、1 枚の画に重ねる。
// 水面に落ちた花びらや葉から群落が育ち、群落に触れると光が枝を伝って走る。

// ---------- 設定 ----------

const CELL = 2;              // 1 セルあたりの CSS px
const GRID_SLACK = 1.08;     // アドレスバーの伸縮程度では作り直さないための余白
const RD_RATE = 260;         // 反応拡散のステップ数 / 秒
const WAVE_RATE = 300;       // 波のステップ数 / 秒
const WARMUP_STEPS = 1300;   // 開いた瞬間に「少し育った群落」を用意するための先行計算

const MAX_SEGS = 32;
const MAX_DROPS = 24;
const MAX_LEAVES = 12;
const MAX_SPLASHES = 40;     // 描画する雨粒の着水（輪と光点）
const SPLASH_LIFE = 1.3;     // 着水の輪が消えるまで（秒）
const BRUSH = 2.6;           // 種の半径（セル）
const SEED_LIFE = 0.12;      // 1 本の線分が種を置き続ける時間（秒）
const DROP_SPACING = 16;     // ドラッグ中、次の波紋までの移動距離（セル）

const TIDE_PERIOD = 56;      // 潮の満ち引きの周期（秒）
const TIDE_AMP = 0.075;      // 引き潮で露出する岸の幅（岸の座標系）

const AGE_OLD = 22;          // 群落が衰え始める年齢（秒）
const AGE_DEAD = 36;         // 衰えきる年齢（秒）

const FIRST_EVENT_AT = 1.2;  // 最初の花びら・葉・大粒の雨（秒）
const WASH_TIME = 2.4;       // 満ち潮が潮だまりを洗い流す時間（秒）

// ---------- シーン ----------
//
// 値の並びは WGSL の Scene 構造体と同じ。切り替えると、この値の間をなめらかに補間する。

const SCENES = {
  dawn: {
    label: '朝焼け',
    event: 'petals',
    params: {
      sun:        [1.00, 0.80, 0.66, 1.20], // 太陽の色, 反射の帯の強さ
      sunPos:     [-0.40, -1.12, 0.90, 1.25], // 太陽の位置（画面の縦横比に対する比）, にじみ, 露出
      ambient:    [0.22, 0.24, 0.30, 0.18], // 環境光, 岩の影の長さ
      sky:        [0.36, 0.30, 0.40, 0.35], // 水面に映る空, コースティクス
      shallow:    [0.72, 0.96, 0.94, 0.05], // 浅い水の透過色, もや
      deep:       [0.12, 0.40, 0.52, 0.00], // 深い水の透過色, 発光
      sand:       [0.74, 0.64, 0.52, 1.80], // 砂, 光が走るときの強さ
      algaeOld:   [0.82, 0.30, 0.40, 0.80], // 育ちきった群落, 水底に届く日の光
      algaeYoung: [1.00, 0.72, 0.74, 0.00], // 伸びている先端
      glowOld:    [0.00, 0.00, 0.00, 0.00],
      glowYoung:  [0.00, 0.00, 0.00, 0.00],
      flash:      [1.00, 0.92, 0.96, 0.00],
      rock:       [0.25, 0.23, 0.27, 0.00],
      mist:       [0.88, 0.78, 0.82, 0.00],
    },
  },
  dusk: {
    label: '夕焼け',
    event: 'leaves',
    params: {
      sun:        [1.00, 0.50, 0.20, 1.20],
      sunPos:     [0.95, -1.05, 0.90, 1.25],
      ambient:    [0.10, 0.07, 0.10, 0.24],
      sky:        [0.30, 0.11, 0.20, 0.45],
      shallow:    [0.85, 0.78, 0.72, 0.00],
      deep:       [0.20, 0.20, 0.38, 0.00],
      sand:       [0.28, 0.24, 0.22, 2.00],
      algaeOld:   [0.66, 0.58, 0.24, 0.90],
      algaeYoung: [1.00, 0.86, 0.36, 0.00],
      glowOld:    [0.00, 0.00, 0.00, 0.00],
      glowYoung:  [0.00, 0.00, 0.00, 0.00],
      flash:      [1.00, 0.86, 0.60, 0.00],
      rock:       [0.13, 0.10, 0.11, 0.00],
      mist:       [0.90, 0.50, 0.30, 0.00],
    },
  },
  night: {
    label: '夜の雨',
    event: 'rain',
    params: {
      sun:        [0.10, 0.12, 0.18, 0.00],
      sunPos:     [0.95, -1.05, 0.00, 1.50],
      ambient:    [0.05, 0.09, 0.12, 0.08],
      sky:        [0.07, 0.09, 0.15, 0.00],
      shallow:    [0.75, 0.85, 0.90, 0.00],
      deep:       [0.25, 0.30, 0.45, 1.00],
      sand:       [0.55, 0.60, 0.62, 2.60],
      algaeOld:   [0.05, 0.08, 0.08, 1.00],
      algaeYoung: [0.10, 0.20, 0.18, 0.00],
      glowOld:    [0.010, 0.105, 0.090, 0.00],
      glowYoung:  [0.36, 1.00, 0.86, 0.00],
      flash:      [0.75, 1.00, 0.98, 0.00],
      rock:       [0.12, 0.13, 0.16, 0.00],
      mist:       [0.00, 0.00, 0.00, 0.00],
    },
  },
};
const SCENE_KEYS = Object.keys(SCENES.dawn.params);

// ---------- WGSL ----------

const common = /* wgsl */ `
  struct Frame {
    grid: vec2u,
    view: vec2f,
    pxPerCell: f32,
    time: f32,
    tide: f32,
    wash: f32,   // 満ち潮の波の位置（0 で止まっている）
  };

  fn idx(x: i32, y: i32) -> u32 {
    let g = vec2i(frame.grid);
    return u32(clamp(y, 0, g.y - 1)) * frame.grid.x + u32(clamp(x, 0, g.x - 1));
  }

  fn hash2(p: vec2f) -> f32 {
    var q = fract(p * vec2f(123.34, 456.21));
    q += dot(q, q + 45.32);
    return fract(q.x * q.y);
  }

  fn vnoise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash2(i), hash2(i + vec2f(1, 0)), u.x),
      mix(hash2(i + vec2f(0, 1)), hash2(i + vec2f(1, 1)), u.x),
      u.y,
    );
  }

  fn fbm(p0: vec2f) -> f32 {
    var p = p0;
    var a = 0.5;
    var s = 0.0;
    for (var i = 0; i < 5; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec2f(17.1, 9.7);
      a *= 0.5;
    }
    return s;
  }

  fn smin(a: f32, b: f32, k: f32) -> f32 {
    let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  // 画面の短辺の半分を 1 とする「岸の座標系」
  fn extent() -> vec2f {
    return frame.view / min(frame.view.x, frame.view.y);
  }

  fn toShore(p: vec2f) -> vec2f {
    return (p - frame.view * 0.5) / (min(frame.view.x, frame.view.y) * 0.5);
  }

  // 満ち潮の波が来る向き：右下が 0、左上が 1
  fn washCoord(p: vec2f) -> f32 {
    return 1.0 - (p.x / frame.view.x * 0.6 + p.y / frame.view.y * 0.4);
  }

  // 水域で正、岩の上で負。左下と右上を岩が縁取る。
  fn shore(s: vec2f) -> f32 {
    let e = extent();
    var d = length((s - vec2f(-e.x, e.y)) * vec2f(1.0, 1.15)) - 0.80;
    d = smin(d, length(s - vec2f(e.x, -e.y)) - 0.62, 0.25);
    d = smin(d, length(s - vec2f(-e.x * 0.42, e.y + 0.06)) - 0.20, 0.20);
    d = smin(d, length(s - vec2f(e.x + 0.06, -e.y * 0.30)) - 0.22, 0.20);
    d = smin(d, length(s - vec2f(-e.x - 0.04, -e.y * 0.55)) - 0.16, 0.20);
    let n = fbm(s * 2.2 + 3.0) - 0.5;
    let m = fbm(s * 7.0 + 11.0) - 0.5;
    return d + n * 0.32 + m * 0.07;
  }
`;

const maskShader = /* wgsl */ `
  @group(0) @binding(0) var<uniform> frame: Frame;
  @group(0) @binding(1) var<storage, read_write> mask: array<f32>;
  ${common}

  @compute @workgroup_size(8, 8)
  fn main(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= frame.grid)) { return; }
    mask[id.y * frame.grid.x + id.x] = shore(toShore(vec2f(id.xy) + 0.5));
  }
`;

const stampShader = /* wgsl */ `
  struct Stamp {
    counts: vec4u,
    segs: array<vec4f, ${MAX_SEGS}>,
    drops: array<vec4f, ${MAX_DROPS}>,
  };

  @group(0) @binding(0) var<uniform> frame: Frame;
  @group(0) @binding(1) var<storage, read> mask: array<f32>;
  @group(0) @binding(2) var<storage, read_write> rd: array<vec4f>;
  @group(0) @binding(3) var<storage, read_write> wave: array<vec2f>;
  @group(0) @binding(4) var<uniform> stamp: Stamp;
  ${common}

  fn distanceToSegment(p: vec2f, a: vec2f, b: vec2f) -> f32 {
    let ab = b - a;
    let t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    return distance(p, a + ab * t);
  }

  @compute @workgroup_size(8, 8)
  fn main(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= frame.grid)) { return; }
    let i = id.y * frame.grid.x + id.x;
    if (mask[i] - frame.tide <= 0.0) { return; }
    let p = vec2f(id.xy) + 0.5;
    var c = rd[i];
    let alive = c.y > 0.1;

    // 線分：何もない所には種を置き、群落の上では光を灯す
    for (var k = 0u; k < stamp.counts.x; k++) {
      let s = stamp.segs[k];
      if (distanceToSegment(p, s.xy, s.zw) < ${BRUSH}) {
        if (alive) {
          c.w = 1.0;
        } else {
          c = vec4f(c.x, 1.0, 0.0, 0.0);
        }
      }
    }

    // 滴：水面をくぼませる。近くの群落は、その刺激で光る。
    var h = wave[i];
    for (var k = 0u; k < stamp.counts.y; k++) {
      let d = stamp.drops[k];
      let r = distance(p, d.xy) / d.w;
      h.x += d.z * exp(-r * r);
      // 光の強さは滴の強さに比例：指や着水した葉ははっきり、雨粒はかすかに
      if (alive && r < 2.5) {
        c.w = max(c.w, clamp(0.08 - d.z * 0.8, 0.0, 0.9));
      }
    }

    rd[i] = c;
    wave[i] = h;
  }
`;

const reactShader = /* wgsl */ `
  @group(0) @binding(0) var<uniform> frame: Frame;
  @group(0) @binding(1) var<storage, read> mask: array<f32>;
  @group(0) @binding(2) var<storage, read> src: array<vec4f>;
  @group(0) @binding(3) var<storage, read_write> dst: array<vec4f>;
  ${common}

  const DA = 1.0;
  const DB = 0.5;
  const DT = ${1 / RD_RATE};

  // x: A, y: B, z: 年齢（秒）, w: 光（群落を伝って広がる）
  @compute @workgroup_size(8, 8)
  fn main(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= frame.grid)) { return; }
    let x = i32(id.x);
    let y = i32(id.y);
    let i = idx(x, y);

    // 岩の上（引き潮で露出した岸も含む）には何も育たない
    let depth = mask[i] - frame.tide;
    if (depth <= 0.0) {
      dst[i] = vec4f(1, 0, 0, 0);
      return;
    }

    let c = src[i];

    // 満ち潮の波が通ったあとは、水底がきれいに洗い流される
    if (frame.wash > 0.0 && washCoord(vec2f(id.xy) + 0.5) < frame.wash) {
      dst[i] = vec4f(mix(c.x, 1.0, 0.1), c.y * 0.9, 0.0, 0.0);
      return;
    }

    let l = src[idx(x - 1, y)];
    let r = src[idx(x + 1, y)];
    let u = src[idx(x, y - 1)];
    let d = src[idx(x, y + 1)];
    let lap =
        (l + r + u + d) * 0.2
      + (src[idx(x - 1, y - 1)] + src[idx(x + 1, y - 1)] + src[idx(x - 1, y + 1)] + src[idx(x + 1, y + 1)]) * 0.05
      - c;

    // 浅瀬は斑点（Mitosis）、深みは枝（Coral）
    let deep = smoothstep(0.04, 0.40, depth);
    let feed = mix(0.0367, 0.0545, deep);
    var kill = mix(0.0649, 0.0620, deep);

    // 岩のきわは浅すぎて育たない（群落が岸の輪郭に沿って伸びるのを防ぐ）
    kill += 0.03 * (1.0 - smoothstep(0.0, 0.07, depth));

    // 古くなった群落は衰え、新しい成長のための場所をあける
    kill += 0.012 * smoothstep(${AGE_OLD}.0, ${AGE_DEAD}.0, c.z);

    let a = c.x;
    let b = c.y;
    let reaction = a * b * b;
    let na = a + DA * lap.x - reaction + feed * (1.0 - a);
    let nb = b + DB * lap.y + reaction - (kill + feed) * b;
    let age = select(max(c.z - DT * 0.5, 0.0), c.z + DT, nb > 0.1);

    // 光は群落の中だけを、隣へ隣へと伝わりながら薄れていく
    let near = max(max(l.w, r.w), max(u.w, d.w));
    let light = max(c.w * 0.975, near * 0.99) * step(0.08, nb);

    dst[i] = vec4f(clamp(na, 0.0, 1.0), clamp(nb, 0.0, 1.0), age, light);
  }
`;

const waveShader = /* wgsl */ `
  @group(0) @binding(0) var<uniform> frame: Frame;
  @group(0) @binding(1) var<storage, read> mask: array<f32>;
  @group(0) @binding(2) var<storage, read> src: array<vec2f>;
  @group(0) @binding(3) var<storage, read_write> dst: array<vec2f>;
  ${common}

  // x: 高さ, y: 速度
  @compute @workgroup_size(8, 8)
  fn main(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= frame.grid)) { return; }
    let x = i32(id.x);
    let y = i32(id.y);
    let i = idx(x, y);

    // 岩に当たった波は跳ね返る
    if (mask[i] - frame.tide <= 0.0) {
      dst[i] = vec2f(0);
      return;
    }

    let c = src[i];
    let lap = src[idx(x - 1, y)].x + src[idx(x + 1, y)].x + src[idx(x, y - 1)].x + src[idx(x, y + 1)].x - 4.0 * c.x;
    let v = (c.y + 0.32 * lap) * 0.9955;
    let h = (c.x + v) * 0.9993;
    dst[i] = vec2f(h, v);
  }
`;

const renderShader = /* wgsl */ `
  struct Scene {
    sun: vec4f,
    sunPos: vec4f,
    ambient: vec4f,
    sky: vec4f,
    shallow: vec4f,
    deep: vec4f,
    sand: vec4f,
    algaeOld: vec4f,
    algaeYoung: vec4f,
    glowOld: vec4f,
    glowYoung: vec4f,
    flash: vec4f,
    rock: vec4f,
    mist: vec4f,
  };

  struct Leaves {
    count: vec4u,
    pose: array<vec4f, ${MAX_LEAVES}>,  // x, y（セル）, 角度, 大きさ（セル）
    look: array<vec4f, ${MAX_LEAVES}>,  // 高さ（0 で着水）, 種類（0: 葉, 1: 花びら）, 不透明度, 色味
  };

  @group(0) @binding(0) var<uniform> frame: Frame;
  @group(0) @binding(1) var<storage, read> rd: array<vec4f>;
  @group(0) @binding(2) var<storage, read> wave: array<vec2f>;
  @group(0) @binding(3) var<uniform> scene: Scene;
  @group(0) @binding(4) var<uniform> leaves: Leaves;

  struct Rain {
    count: vec4u,
    drops: array<vec4f, ${MAX_SPLASHES}>,  // x, y（セル）, 経過時間（秒）, 大きさ
  };
  @group(0) @binding(5) var<uniform> rain: Rain;
  ${common}

  @vertex
  fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    var pos = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
    return vec4f(pos[i], 0, 1);
  }

  fn sampleRD(p: vec2f) -> vec4f {
    let q = p - 0.5;
    let i = vec2i(floor(q));
    let f = fract(q);
    return mix(
      mix(rd[idx(i.x, i.y)], rd[idx(i.x + 1, i.y)], f.x),
      mix(rd[idx(i.x, i.y + 1)], rd[idx(i.x + 1, i.y + 1)], f.x),
      f.y,
    );
  }

  fn sampleH(p: vec2f) -> f32 {
    let q = p - 0.5;
    let i = vec2i(floor(q));
    let f = fract(q);
    return mix(
      mix(wave[idx(i.x, i.y)].x, wave[idx(i.x + 1, i.y)].x, f.x),
      mix(wave[idx(i.x, i.y + 1)].x, wave[idx(i.x + 1, i.y + 1)].x, f.x),
      f.y,
    );
  }

  fn sunShore() -> vec2f {
    return scene.sunPos.xy * extent();
  }

  // 水底に揺れる光の網目
  fn caustic(q: vec2f, t: f32) -> f32 {
    let n1 = vnoise(q * 16.0 + vec2f(t * 0.45, t * 0.3));
    let n2 = vnoise(q * 25.0 - vec2f(t * 0.36, -t * 0.4) + n1 * 1.3);
    let v = 1.0 - abs(n1 + n2 - 1.0) * 2.4;
    return pow(clamp(v, 0.0, 1.0), 5.0);
  }

  // 反射の帯の中で瞬く、十字のきらめき
  fn sparkle(q: vec2f, t: f32) -> f32 {
    let g = q * 38.0;
    let id = floor(g);
    let f = fract(g) - 0.5;
    let r = hash2(id);
    let off = vec2f(hash2(id + 7.1), hash2(id + 3.7)) - 0.5;
    let d = f - off * 0.5;
    let twinkle = pow(max(sin(t * (2.0 + r * 4.0) + r * 40.0), 0.0), 12.0) * step(0.55, r);
    let star =
        exp(-abs(d.x) * 60.0) * exp(-abs(d.y) * 7.0)
      + exp(-abs(d.y) * 60.0) * exp(-abs(d.x) * 7.0)
      + exp(-dot(d, d) * 500.0);
    return star * twinkle;
  }

  fn waterColor(p: vec2f, s: vec2f, sd: f32) -> vec3f {
    let t = frame.time;

    // 水面の傾き：計算した波 + ごく弱いさざ波
    var slope = vec2f(
      sampleH(p + vec2f(1, 0)) - sampleH(p - vec2f(1, 0)),
      sampleH(p + vec2f(0, 1)) - sampleH(p - vec2f(0, 1)),
    ) * 0.5;
    slope += vec2f(
      sin(s.x * 23.0 + t * 1.1 + sin(s.y * 17.0 + t * 0.7)),
      sin(s.y * 19.0 - t * 0.9 + sin(s.x * 13.0 - t * 0.5)),
    ) * 0.004;

    // 水底：傾きのぶんだけずれた位置を読む（屈折）
    let fp = p + slope * 9.0;
    let c = sampleRD(fp);
    let gx = sampleRD(fp + vec2f(1, 0)).y - sampleRD(fp - vec2f(1, 0)).y;
    let gy = sampleRD(fp + vec2f(0, 1)).y - sampleRD(fp - vec2f(0, 1)).y;
    let edge = smoothstep(0.04, 0.22, length(vec2f(gx, gy)));
    let cover = smoothstep(0.06, 0.24, c.y);
    let youth = 1.0 - smoothstep(0.2, 2.2, c.z);
    let vital = 1.0 - 0.8 * smoothstep(${AGE_OLD - 4}.0, ${AGE_DEAD}.0, c.z);
    // 二乗して、弱い光（雨粒）はかすかに、強い光（指）ははっきり見せる
    let flash = c.w * c.w;
    var halo = (
      sampleRD(fp + vec2f(5, 0)).w + sampleRD(fp - vec2f(5, 0)).w +
      sampleRD(fp + vec2f(0, 5)).w + sampleRD(fp - vec2f(0, 5)).w
    ) * 0.25;
    halo *= halo;

    // 水底の明るさ：岩の影とコースティクス
    let sunP = sunShore();
    let toSun = normalize(sunP - s);
    let lit = smoothstep(-0.03, 0.10, shore(s + toSun * scene.ambient.w) - frame.tide);
    let caus = caustic(toShore(fp), t) * scene.sky.w;
    let light = scene.ambient.rgb + scene.sun.rgb * lit * scene.algaeOld.a * (0.6 + caus * 1.4);

    let sandTex = 0.8 + 0.4 * vnoise(s * 26.0) * vnoise(s * 9.0 + 4.0);
    let algae = mix(scene.algaeOld.rgb, scene.algaeYoung.rgb, youth);
    let albedo = mix(scene.sand.rgb * sandTex, algae, cover * mix(0.35, 1.0, vital)) * (1.0 - edge * 0.25);
    let deep = smoothstep(0.0, 0.7, sd);
    var col = albedo * light * mix(scene.shallow.rgb, scene.deep.rgb, deep);

    // 夜は群落そのものが光る。触れられた所は、どのシーンでも光が走る。
    col += scene.deep.a * (vital * scene.glowOld.rgb * cover + scene.glowYoung.rgb * youth * (cover * 0.4 + edge * 0.35));
    col += scene.flash.rgb * (flash * (0.3 + cover) + halo * 0.7) * scene.sand.a;

    // 水面：空の映り込み
    let facing = dot(-slope, toSun);
    let skyNear = 0.6 + 1.4 * exp(-length(s - sunP) * 0.7);
    col += scene.sky.rgb * skyNear * (0.12 + smoothstep(0.0, 0.05, abs(facing)) * 0.5);

    // 太陽の反射：画面の隅から中央へ伸びる帯
    let goal = vec2f(-scene.sunPos.x * 0.1, 0.28);
    let axis = normalize(goal - sunP);
    let len = length(goal - sunP);
    let rel = s - slope * 1.6 - sunP;
    let along = dot(rel, axis);
    let across = dot(rel, vec2f(-axis.y, axis.x));
    let k = clamp(along / len, 0.0, 1.2);
    let fall = smoothstep(-0.05, 0.2, along) * (1.0 - smoothstep(len * 0.6, len * 1.1, along));
    let w = 0.03 + 0.09 * k;
    let v = across / w;
    let path = exp(-v * v) * fall;
    let wide = exp(-v * v / 10.24) * fall;
    let n1 = vnoise(vec2f(along * 15.0 - t * 0.5, across * 46.0 + t * 0.35));
    let n2 = vnoise(vec2f(along * 33.0 + t * 0.8, across * 80.0 - t * 0.2));
    let broken = smoothstep(0.45, 0.85, n1 * 0.62 + n2 * 0.38);
    let glint = smoothstep(0.012, 0.07, facing);
    let strength = scene.sun.a;
    col += scene.sun.rgb * strength * (path * (0.2 + 1.6 * broken) + glint * (0.1 + 1.6 * wide));
    col += mix(scene.sun.rgb, vec3f(1.0), 0.5) * strength * sparkle(s - slope * 1.6, t) * wide * 5.0;

    // 雨粒の着水：一瞬の光点と、広がって消える細い輪
    let splashCol = scene.sky.rgb * 2.5 + vec3f(0.22, 0.26, 0.32);
    for (var k = 0u; k < rain.count.x; k++) {
      let drop = rain.drops[k];
      let age = drop.z;
      let r = distance(p, drop.xy);
      let radius = drop.w * (0.8 + age * 11.0);
      let width = 0.7 + age * 1.2;
      let x = (r - radius) / width;
      let ring = exp(-x * x) * exp(-age * 2.6);
      let y = (r - radius * 0.55) / width;
      let inner = exp(-y * y) * exp(-age * 4.0) * step(0.15, age);
      let spot = exp(-r * r / (drop.w * drop.w * 0.8)) * exp(-age * 16.0);
      col += splashCol * (ring * 0.55 + inner * 0.3 + spot * 1.4);
    }

    // 水際の細い光
    let pxs = 2.0 / min(frame.view.x, frame.view.y) / frame.pxPerCell;
    col += (scene.sky.rgb + scene.sun.rgb * 0.3) * 0.25 * (1.0 - smoothstep(0.0, pxs * 5.0, sd));
    return col;
  }

  fn rockHeight(s: vec2f) -> f32 {
    return smoothstep(0.0, 0.3, frame.tide - shore(s)) * 0.6 + fbm(s * 5.0 + 2.0) * 0.45 + vnoise(s * 30.0) * 0.05;
  }

  fn rockColor(s: vec2f, sd: f32) -> vec3f {
    let eps = 0.006;
    let h0 = rockHeight(s);
    let hx = rockHeight(s + vec2f(eps, 0)) - h0;
    let hy = rockHeight(s + vec2f(0, eps)) - h0;
    let n = normalize(vec3f(-hx / eps * 0.16, -hy / eps * 0.16, 1.0));
    let toSun = normalize(sunShore() - s);
    let light = normalize(vec3f(toSun * 0.85, 0.45));
    let hv = normalize(light + vec3f(0, 0, 1));

    // 水際ほど濡れて暗く、よく光る。引き潮で現れた岸はとくに。
    let wet = 1.0 - smoothstep(0.0, 0.10, -sd);
    let tidal = smoothstep(0.0, 0.01, shore(s)) * step(sd, 0.0);
    let wetness = max(wet, tidal);

    let tone = fbm(s * 3.0 + 7.0);
    var base = scene.rock.rgb * mix(0.35, 1.0, tone);
    base *= mix(1.0, 0.6, wetness);
    let diffuse = max(dot(n, light), 0.0);
    let spec = pow(max(dot(n, hv), 0.0), mix(24.0, 90.0, wetness)) * mix(0.10, 0.65, wetness);
    let ao = smoothstep(0.0, 0.6, h0);
    let sunLight = scene.sun.rgb * 1.6 + vec3f(0.35, 0.40, 0.55) * (1.0 - min(scene.sun.a, 1.0));
    // 低い太陽が、岩の稜線だけを縁取る
    let rim = pow(max(dot(n.xy, toSun) * 3.0, 0.0), 2.0) * (1.0 - smoothstep(0.0, 0.08, -sd) * 0.6);
    return base * (scene.ambient.rgb * 2.0 + sunLight * diffuse) * (0.55 + 0.45 * ao)
      + sunLight * spec * 0.6
      + scene.sun.rgb * rim * 0.35 * min(scene.sun.a, 1.0);
  }

  // 葉と花びらの形。局所座標で、葉先・花びらの先が -y、付け根が +y。

  // もみじ：手のひらのように 7 つに深く裂け、裂片の先がとがる
  const MOMIJI_CENTER = vec2f(0.0, 0.12);
  const MOMIJI_PALM = 0.26;
  const MOMIJI_SPREAD = 0.8;   // 裂片どうしの角度
  const MOMIJI_WIDTH = 0.5;    // 裂片の角度の幅（小さいほど深く裂ける）

  fn momijiLobe(k: i32) -> f32 {
    var lens = array<f32, 4>(1.0, 0.93, 0.78, 0.5);
    return lens[abs(k)];
  }

  fn segmentDistance(p: vec2f, a: vec2f, b: vec2f) -> f32 {
    let ab = b - a;
    let t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
    return distance(p, a + ab * t);
  }

  fn momiji(q: vec2f) -> f32 {
    let v = q - MOMIJI_CENTER;
    let r = length(v);
    let phi = atan2(v.x, -v.y);
    var edge = MOMIJI_PALM;
    for (var k = -3; k <= 3; k++) {
      let t = max(0.0, 1.0 - abs(phi - f32(k) * MOMIJI_SPREAD) / MOMIJI_WIDTH);
      edge = max(edge, MOMIJI_PALM + (momijiLobe(k) - MOMIJI_PALM) * pow(t, 0.65));
    }
    edge *= 1.0 + 0.035 * sin(phi * 46.0);  // 縁の細かいギザギザ
    var d = (r - edge) * 0.6;
    d = min(d, segmentDistance(q, MOMIJI_CENTER, vec2f(0.06, 0.95)) - 0.035);  // 葉柄
    return d;
  }

  // 桜の花びら：付け根が細く先が広い。先端に小さな V 字の切れ込み。
  fn sdUnevenCapsule(p0: vec2f, r1: f32, r2: f32, h: f32) -> f32 {
    let p = vec2f(abs(p0.x), p0.y);
    let b = (r1 - r2) / h;
    let a = sqrt(1.0 - b * b);
    let k = dot(p, vec2f(-b, a));
    if (k < 0.0) { return length(p) - r1; }
    if (k > a * h) { return length(p - vec2f(0.0, h)) - r2; }
    return dot(p, vec2f(a, b)) - r1;
  }

  fn petal(q: vec2f) -> f32 {
    var d = sdUnevenCapsule(q - vec2f(0.0, -0.28), 0.58, 0.09, 1.12);
    let notch = (abs(q.x) * 1.8 + (q.y + 0.66)) / 2.06;
    return max(d, -notch);
  }

  fn leafShape(q: vec2f, kind: f32) -> f32 {
    if (kind < 0.5) {
      return momiji(q);
    }
    return petal(q);
  }

  fn leafColor(q: vec2f, kind: f32, tint: f32) -> vec3f {
    if (kind < 0.5) {
      let crimson = vec3f(0.74, 0.07, 0.05);
      let scarlet = vec3f(0.92, 0.22, 0.06);
      let orange = vec3f(0.96, 0.50, 0.08);
      var c = select(mix(scarlet, orange, tint * 2.0 - 1.0), mix(crimson, scarlet, tint * 2.0), tint < 0.5);
      let v = q - MOMIJI_CENTER;
      let r = length(v);
      let phi = atan2(v.x, -v.y);
      // 付け根のあたりは少し明るく、縁は少し暗く
      c = mix(c, vec3f(0.98, 0.62, 0.16), (1.0 - smoothstep(0.0, 0.5, r)) * 0.3);
      c *= 0.9 + 0.1 * smoothstep(0.9, 0.3, r);
      // 葉脈：付け根から各裂片の先へ
      var vein = 0.0;
      for (var k = -3; k <= 3; k++) {
        let a = phi - f32(k) * MOMIJI_SPREAD;
        let line = 1.0 - smoothstep(0.008, 0.02, r * abs(sin(a)));
        vein = max(vein, line * step(0.0, cos(a)) * step(r, momijiLobe(k) * 0.85));
      }
      c *= 1.0 - 0.3 * vein;
      c *= 0.88 + 0.12 * vnoise(q * 9.0 + tint * 30.0);
      return c;
    }
    // 先は白っぽく、付け根に向かって紅が濃くなる
    let t = smoothstep(-0.6, 0.85, q.y);
    var c = mix(vec3f(1.0, 0.93, 0.95), vec3f(0.95, 0.56, 0.68), t * (0.75 + tint * 0.25));
    // 縦に走る淡い筋
    let ridge = abs(sin(atan2(q.x, q.y - 0.85) * 22.0));
    c *= 1.0 - 0.05 * smoothstep(0.85, 1.0, ridge) * (1.0 - t * 0.5);
    return c;
  }

  fn rotate(v: vec2f, a: f32) -> vec2f {
    let c = cos(a);
    let s = sin(a);
    return vec2f(c * v.x + s * v.y, -s * v.x + c * v.y);
  }

  fn drawLeaves(col0: vec3f, p: vec2f, s: vec2f) -> vec3f {
    var col = col0;
    let toSun = normalize(sunShore() - s);
    let sunAmount = scene.sun.a;
    let px = 1.0 / frame.pxPerCell;

    // 影を先に落としてから、葉を重ねる
    for (var k = 0u; k < leaves.count.x; k++) {
      let pose = leaves.pose[k];
      let look = leaves.look[k];
      let size = pose.w * (1.0 + look.x * 1.2);
      let offset = -toSun * (1.5 + look.x * 40.0);
      let q = rotate(p - pose.xy - offset, pose.z) / size;
      let soft = 0.1 + look.x * 0.6;
      let a = (1.0 - smoothstep(-soft, soft, leafShape(q, look.y))) * look.z * (0.5 - look.x * 0.25);
      col *= 1.0 - a * sunAmount;
    }

    for (var k = 0u; k < leaves.count.x; k++) {
      let pose = leaves.pose[k];
      let look = leaves.look[k];
      let size = pose.w * (1.0 + look.x * 1.2);
      let q = rotate(p - pose.xy, pose.z) / size;
      let blur = px / size * 1.5 + look.x * 0.2;
      let a = (1.0 - smoothstep(-blur, blur, leafShape(q, look.y))) * look.z;
      let shade = 0.55 + 0.45 * smoothstep(-0.8, 0.8, dot(q, rotate(toSun, pose.z)));
      let lightCol = scene.ambient.rgb * 1.5 + scene.sun.rgb * shade * 1.1;
      col = mix(col, leafColor(q, look.y, look.w) * lightCol, a);
    }
    return col;
  }

  @fragment
  fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
    let p = pos.xy / frame.pxPerCell;
    let s = toShore(p);
    let sd = shore(s) - frame.tide;
    let pxs = 2.0 / min(frame.view.x, frame.view.y) / frame.pxPerCell;

    var col: vec3f;
    if (sd > pxs) {
      col = waterColor(p, s, sd);
    } else if (sd < -pxs) {
      col = rockColor(s, sd);
    } else {
      col = mix(rockColor(s, sd), waterColor(p, s, max(sd, 0.0)), smoothstep(-pxs, pxs, sd));
    }
    col = drawLeaves(col, p, s);

    // 満ち潮：泡立つ波の先端と、その後ろに残る白い濁り
    if (frame.wash > 0.0) {
      let wobble = (vnoise(s * 5.0 + vec2f(0.0, frame.time * 0.8)) - 0.5) * 0.05;
      let d = frame.wash - washCoord(p) + wobble;
      let n = vnoise(s * 18.0 + vec2f(frame.time * 2.0, 0.0)) * 0.55 + vnoise(s * 41.0 - frame.time * 1.5) * 0.45;
      let line = exp(-d * d / 0.0008) * (0.65 + 0.5 * n);
      let veil = select(0.0, exp(-d * 6.0), d > 0.0) * (0.35 + 0.45 * smoothstep(0.3, 0.8, n));
      let foam = clamp(line + veil * 0.7, 0.0, 1.0);
      let foamCol = clamp(scene.ambient.rgb * 2.5 + scene.sun.rgb * 0.7 + vec3f(0.15), vec3f(0), vec3f(1));
      col = mix(col, foamCol, foam * smoothstep(-0.06, 0.0, sd));
    }

    // まぶしさ：太陽のある隅から光がにじむ
    let dsun = length(s - sunShore());
    col += scene.sun.rgb * scene.sunPos.z * (0.35 * exp(-dsun * 1.0) + 1.2 * exp(-dsun * 3.5));
    col = mix(col, scene.mist.rgb, scene.shallow.a);

    col = 1.0 - exp(-max(col, vec3f(0)) * scene.sunPos.w);

    // 周辺減光と粒子感
    let uv = p / frame.view;
    col *= 1.0 - 0.4 * pow(length((uv - 0.5) * vec2f(1.1, 1.0)), 2.2);
    col += (hash2(pos.xy + fract(frame.time) * 91.0) - 0.5) * 0.012;
    return vec4f(col, 1);
  }
`;

// ---------- 起動 ----------

const canvas = document.querySelector('.stage');

const showNotice = (message) => {
  const notice = document.querySelector('.notice');
  notice.querySelector('[data-notice]').textContent = message;
  notice.hidden = false;
};

const main = async () => {
  if (!navigator.gpu) {
    showNotice('このデモは WebGPU に対応したブラウザ（Chrome / Edge / Safari 26 以降など）で動作します。');
    return;
  }
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    showNotice('WebGPU に対応した GPU が見つかりませんでした。');
    return;
  }
  const device = await adapter.requestDevice();
  device.lost.then((info) => {
    if (info.reason !== 'destroyed') {
      showNotice('GPU との接続が切れました。ページを再読み込みしてください。');
    }
  });

  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });

  // ---------- パイプライン ----------

  const computePipeline = (code) => device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code }), entryPoint: 'main' },
  });
  const maskPipeline = computePipeline(maskShader);
  const stampPipeline = computePipeline(stampShader);
  const reactPipeline = computePipeline(reactShader);
  const wavePipeline = computePipeline(waveShader);

  const renderModule = device.createShaderModule({ code: renderShader });
  const renderPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module: renderModule, entryPoint: 'vs' },
    fragment: { module: renderModule, entryPoint: 'fs', targets: [{ format }] },
  });

  // ---------- 一様変数 ----------

  const uniform = (bytes) => device.createBuffer({
    size: bytes,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const frameData = new ArrayBuffer(32);
  const frameU32 = new Uint32Array(frameData);
  const frameF32 = new Float32Array(frameData);
  const frameBuffer = uniform(frameData.byteLength);

  const stampData = new ArrayBuffer(16 + (MAX_SEGS + MAX_DROPS) * 16);
  const stampU32 = new Uint32Array(stampData, 0, 4);
  const stampF32 = new Float32Array(stampData, 16);
  const stampBuffer = uniform(stampData.byteLength);

  const sceneData = new Float32Array(SCENE_KEYS.length * 4);
  const sceneBuffer = uniform(sceneData.byteLength);

  const leafData = new ArrayBuffer(16 + MAX_LEAVES * 2 * 16);
  const leafU32 = new Uint32Array(leafData, 0, 4);
  const leafF32 = new Float32Array(leafData, 16);
  const leafBuffer = uniform(leafData.byteLength);

  const rainData = new ArrayBuffer(16 + MAX_SPLASHES * 16);
  const rainU32 = new Uint32Array(rainData, 0, 4);
  const rainF32 = new Float32Array(rainData, 16);
  const rainBuffer = uniform(rainData.byteLength);

  // ---------- 格子（画面サイズに合わせて作る） ----------

  const view = { w: 0, h: 0, pxPerCell: CELL };
  let sim = null;

  const writeFrame = (time, tide, wash = 0) => {
    frameU32[0] = sim.w;
    frameU32[1] = sim.h;
    frameF32[2] = view.w;
    frameF32[3] = view.h;
    frameF32[4] = view.pxPerCell;
    frameF32[5] = time;
    frameF32[6] = tide;
    frameF32[7] = wash;
    device.queue.writeBuffer(frameBuffer, 0, frameData);
  };

  const createSim = () => {
    const w = Math.ceil(view.w * GRID_SLACK / 8) * 8;
    const h = Math.ceil(view.h * GRID_SLACK / 8) * 8;
    const storage = (bytes) => device.createBuffer({
      size: bytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const mask = storage(w * h * 4);
    const rd = [0, 1].map(() => storage(w * h * 16));
    const wave = [0, 1].map(() => storage(w * h * 8));
    const bind = (pipeline, ...buffers) => device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });

    return {
      w,
      h,
      mask,
      rd,
      wave,
      maskGroup: bind(maskPipeline, frameBuffer, mask),
      stampGroup: bind(stampPipeline, frameBuffer, mask, rd[0], wave[0], stampBuffer),
      reactGroups: [0, 1].map((i) => bind(reactPipeline, frameBuffer, mask, rd[i], rd[1 - i])),
      waveGroups: [0, 1].map((i) => bind(wavePipeline, frameBuffer, mask, wave[i], wave[1 - i])),
      renderGroup: bind(renderPipeline, frameBuffer, rd[0], wave[0], sceneBuffer, leafBuffer, rainBuffer),
    };
  };

  const dispatch = (pass, pipeline, group) => {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(sim.w / 8, sim.h / 8);
  };

  // 偶数回まわすと、結果はいつもバッファ 0 に戻る
  const runSteps = (pass, pipeline, groups, steps) => {
    pass.setPipeline(pipeline);
    for (let i = 0; i < steps; i++) {
      pass.setBindGroup(0, groups[i % 2]);
      pass.dispatchWorkgroups(sim.w / 8, sim.h / 8);
    }
  };

  const computeMask = () => {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    dispatch(pass, maskPipeline, sim.maskGroup);
    pass.end();
    device.queue.submit([encoder.finish()]);
  };

  // ---------- 種と滴 ----------

  const segs = [];   // { a: [x, y], b: [x, y], life }
  const drops = [];  // { p: [x, y], strength, radius }
  let clock = 0;

  const addSeg = (a, b, life = SEED_LIFE) => {
    segs.push({ a, b, life });
    if (segs.length > MAX_SEGS) {
      segs.shift();
    }
  };
  const addDrop = (p, strength, radius) => {
    drops.push({ p, strength, radius });
    if (drops.length > MAX_DROPS) {
      drops.shift();
    }
  };

  // 岸の座標系 → セル
  const fromShore = ([sx, sy]) => {
    const half = Math.min(view.w, view.h) / 2;
    return [view.w / 2 + sx * half, view.h / 2 + sy * half];
  };
  const extent = () => {
    const m = Math.min(view.w, view.h);
    return [view.w / m, view.h / m];
  };

  const randomWaterPoint = () => {
    const [ex, ey] = extent();
    return fromShore([(Math.random() - 0.5) * ex * 1.2, (Math.random() - 0.45) * ey * 1.1]);
  };

  // ---------- シーン ----------

  const initialScene = new URLSearchParams(location.search).get('scene');
  let sceneKey = SCENES[initialScene] ? initialScene : 'dusk';
  const sceneNow = {};
  for (const key of SCENE_KEYS) {
    sceneNow[key] = [...SCENES[sceneKey].params[key]];
  }

  const blendScene = (dt) => {
    const target = SCENES[sceneKey].params;
    const k = 1 - Math.exp(-dt * 2.2);
    SCENE_KEYS.forEach((key, i) => {
      for (let j = 0; j < 4; j++) {
        sceneNow[key][j] += (target[key][j] - sceneNow[key][j]) * k;
        sceneData[i * 4 + j] = sceneNow[key][j];
      }
    });
    device.queue.writeBuffer(sceneBuffer, 0, sceneData);
  };

  // ---------- 花びらと葉 ----------

  const leaves = [];

  const spawnLeaf = (kind, at = randomWaterPoint()) => {
    const fall = 2.6 + Math.random() * 0.8;
    leaves.push({
      kind,
      x: at[0] - 18 - Math.random() * 10,
      y: at[1] - 6,
      target: at,
      fall,
      height: 1,
      vx: 0,
      vy: 0,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 3,
      size: kind === 0 ? 12 + Math.random() * 3 : 8 + Math.random() * 2,
      tint: Math.random(),
      phase: Math.random() * 10,
      opacity: 0,
      age: 0,
      fading: false,
    });
    if (leaves.length > MAX_LEAVES) {
      leaves.shift();
    }
  };

  const updateLeaves = (dt) => {
    for (const leaf of leaves) {
      leaf.age += dt;
      if (leaf.height > 0) {
        // ひらひらと舞いながら、着水点へ近づく
        const t = 1 - leaf.height;
        leaf.height = Math.max(0, leaf.height - dt / leaf.fall);
        const sway = Math.sin(leaf.age * 2.6 + leaf.phase) * 10 * leaf.height;
        leaf.x += (leaf.target[0] + sway - leaf.x) * Math.min(1, dt * (1.2 + t * 3));
        leaf.y += (leaf.target[1] - leaf.y) * Math.min(1, dt * (1.2 + t * 3));
        leaf.angle += (leaf.spin + Math.sin(leaf.age * 3 + leaf.phase) * 1.5) * dt;
        leaf.opacity = Math.min(1, leaf.opacity + dt * 1.5);
        if (leaf.height === 0) {
          // 着水：波紋が広がり、その下に種が残る
          const p = [leaf.x, leaf.y];
          addDrop(p, -1.4, 3.4);
          addSeg(p, p, SEED_LIFE * 1.6);
          leaf.spin *= 0.3;
        }
      } else {
        // 水面に浮かび、ゆっくり流される
        leaf.vx += (3.2 - leaf.vx) * dt * 0.3;
        leaf.vy += (1.4 - leaf.vy) * dt * 0.3;
        leaf.x += leaf.vx * dt;
        leaf.y += leaf.vy * dt;
        leaf.angle += leaf.spin * dt;
        leaf.spin *= Math.exp(-dt * 0.6);
        if (leaf.age > 40) {
          leaf.fading = true;
        }
      }
      if (leaf.fading) {
        leaf.opacity -= dt * 0.6;
      }
    }
    for (let i = leaves.length - 1; i >= 0; i--) {
      const leaf = leaves[i];
      const outside = leaf.x < -30 || leaf.y < -30 || leaf.x > view.w + 30 || leaf.y > view.h + 30;
      if ((leaf.fading && leaf.opacity <= 0) || outside) {
        leaves.splice(i, 1);
      }
    }
  };

  // 指が触れた所の近くの葉は、波に押されて離れていく
  const pushLeaves = (p, power) => {
    for (const leaf of leaves) {
      if (leaf.height > 0) {
        continue;
      }
      const dx = leaf.x - p[0];
      const dy = leaf.y - p[1];
      const d = Math.hypot(dx, dy);
      if (d < 40 && d > 0.01) {
        const f = (40 - d) / 40 * power;
        leaf.vx += dx / d * f;
        leaf.vy += dy / d * f;
        leaf.spin += (Math.random() - 0.5) * f * 0.2;
      }
    }
  };

  // 雨粒の着水（描画だけに使う）
  const splashes = [];

  const writeRain = () => {
    for (let i = splashes.length - 1; i >= 0; i--) {
      if (clock - splashes[i].born > SPLASH_LIFE) {
        splashes.splice(i, 1);
      }
    }
    rainU32[0] = splashes.length;
    splashes.forEach(({ p, born, size }, i) => rainF32.set([p[0], p[1], clock - born, size], i * 4));
    device.queue.writeBuffer(rainBuffer, 0, rainData);
  };

  const writeLeaves = () => {
    leafU32[0] = leaves.length;
    leaves.forEach((leaf, i) => {
      leafF32.set([leaf.x, leaf.y, leaf.angle, leaf.size], i * 4);
      leafF32.set([leaf.height, leaf.kind, Math.max(0, leaf.opacity), leaf.tint], (MAX_LEAVES + i) * 4);
    });
    device.queue.writeBuffer(leafBuffer, 0, leafData);
  };

  // ---------- シーンごとの出来事 ----------

  // 太陽（夜は雨雲の切れ間）の反射と、暗い水面の境目
  const introPoint = () => {
    const [ex, ey] = extent();
    const sx = SCENES[sceneKey].params.sunPos[0];
    const o = [sx * ex, -ey * 1.05];
    const goal = [-sx * 0.1, 0.28];
    const d = [goal[0] - o[0], goal[1] - o[1]];
    const len = Math.hypot(...d);
    const axis = [d[0] / len, d[1] / len];
    const t = len * 0.62;
    const side = 0.14 * Math.sign(sx);
    return fromShore([o[0] + axis[0] * t + axis[1] * side, o[1] + axis[1] * t - axis[0] * side]);
  };

  let nextEvent = FIRST_EVENT_AT;
  let firstEvent = true;
  let rainCarry = 0;

  const runEvents = (dt) => {
    const { event } = SCENES[sceneKey];
    if (event === 'rain') {
      // 雨粒は小さな輪を描き、触れた群落をかすかに光らせる。ごくまれに種も運ぶ。
      // 水面の計算に入れる揺れは小さくして、水底がちらつかないようにする。
      rainCarry += dt * 16;
      while (rainCarry >= 1) {
        rainCarry -= 1;
        const p = [Math.random() * view.w, Math.random() * view.h];
        addDrop(p, -0.22, 1.3);
        splashes.push({ p, born: clock, size: 1.4 + Math.random() * 1.2 });
        if (splashes.length > MAX_SPLASHES) {
          splashes.shift();
        }
        if (Math.random() < 0.03) {
          addSeg(p, p);
        }
      }
      if (clock > nextEvent) {
        const p = firstEvent ? introPoint() : randomWaterPoint();
        addDrop(p, -1.6, 3.2);
        addSeg(p, p, SEED_LIFE * 1.5);
        firstEvent = false;
        nextEvent = clock + 9 + Math.random() * 6;
      }
      return;
    }
    if (clock > nextEvent) {
      spawnLeaf(event === 'leaves' ? 0 : 1, firstEvent ? introPoint() : randomWaterPoint());
      firstEvent = false;
      nextEvent = clock + (event === 'leaves' ? 4.5 + Math.random() * 3 : 3 + Math.random() * 2.5);
    }
  };

  const setScene = (key) => {
    if (!SCENES[key] || key === sceneKey) {
      return;
    }
    sceneKey = key;
    const kind = { leaves: 0, petals: 1 }[SCENES[key].event];
    for (const leaf of leaves) {
      if (leaf.kind !== kind) {
        leaf.fading = true;
      }
    }
    nextEvent = clock + 1.5;
    firstEvent = true;
    const url = new URL(location.href);
    url.searchParams.set('scene', key);
    history.replaceState(null, '', url);
  };

  // ---------- 入力 ----------

  const pointers = new Map();

  const toCells = (event) => {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX - rect.left) / CELL, (event.clientY - rect.top) / CELL];
  };

  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    const p = toCells(event);
    pointers.set(event.pointerId, { p, travel: 0 });
    addSeg(p, p);
    addDrop(p, -1.8, 3.2);
    pushLeaves(p, 14);
  });
  canvas.addEventListener('pointermove', (event) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) {
      return;
    }
    const p = toCells(event);
    addSeg(pointer.p, p);
    pointer.travel += Math.hypot(p[0] - pointer.p[0], p[1] - pointer.p[1]);
    if (pointer.travel > DROP_SPACING) {
      addDrop(p, -0.9, 2.6);
      pushLeaves(p, 8);
      pointer.travel = 0;
    }
    pointer.p = p;
  });
  const release = (event) => {
    pointers.delete(event.pointerId);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  // ---------- 状態の初期化 ----------

  const writeStamp = () => {
    stampU32[0] = segs.length;
    stampU32[1] = drops.length;
    segs.forEach(({ a, b }, i) => stampF32.set([a[0], a[1], b[0], b[1]], i * 4));
    drops.forEach(({ p, strength, radius }, i) => stampF32.set([p[0], p[1], strength, radius], (MAX_SEGS + i) * 4));
    device.queue.writeBuffer(stampBuffer, 0, stampData);
  };

  // 開いた瞬間に見える、左下の岩陰の群落
  const seedColony = () => {
    const [ex, ey] = extent();
    const arcs = [
      { r: 1.02, from: 0.18, to: 0.62 },
      { r: 1.12, from: 0.75, to: 1.15 },
      { r: 0.98, from: 1.05, to: 1.3 },
    ];
    for (const { r, from, to } of arcs) {
      let prev = null;
      for (let t = from; t <= to + 1e-6; t += (to - from) / 4) {
        const p = fromShore([-ex + r * Math.cos(t), ey - r * Math.sin(t) * 0.87]);
        if (prev) {
          addSeg(prev, p, 0);
        }
        prev = p;
      }
    }
    const dot = fromShore([-ex + 1.25, ey - 0.35]);
    addSeg(dot, dot, 0);
  };

  const resetState = () => {
    const cells = new Float32Array(sim.w * sim.h * 4);
    for (let i = 0; i < sim.w * sim.h; i++) {
      cells[i * 4] = 1;
    }
    sim.rd.forEach((buffer) => device.queue.writeBuffer(buffer, 0, cells));
    const still = new Float32Array(sim.w * sim.h * 2);
    sim.wave.forEach((buffer) => device.queue.writeBuffer(buffer, 0, still));

    segs.length = 0;
    drops.length = 0;
    writeFrame(clock, 0);
    computeMask();
    seedColony();
    writeStamp();
    segs.length = 0;

    // 開いた瞬間から群落が見えるように、先に育てておく
    const chunk = 300;
    for (let done = 0; done < WARMUP_STEPS; done += chunk) {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      if (done === 0) {
        dispatch(pass, stampPipeline, sim.stampGroup);
      }
      runSteps(pass, reactPipeline, sim.reactGroups, Math.min(chunk, WARMUP_STEPS - done));
      pass.end();
      device.queue.submit([encoder.finish()]);
    }
  };

  // ---------- 画面サイズ ----------

  const resize = () => {
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    const maxPixels = 3.2e6;
    if (cssW * cssH * dpr * dpr > maxPixels) {
      dpr = Math.sqrt(maxPixels / (cssW * cssH));
    }
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    view.w = cssW / CELL;
    view.h = cssH / CELL;
    view.pxPerCell = canvas.width / view.w;

    const fits = sim && view.w <= sim.w && view.h <= sim.h && view.w > sim.w * 0.8 && view.h > sim.h * 0.75;
    if (fits) {
      writeFrame(clock, 0);
      computeMask();
    } else {
      sim?.mask.destroy();
      sim?.rd.forEach((b) => b.destroy());
      sim?.wave.forEach((b) => b.destroy());
      sim = createSim();
      resetState();
    }
  };

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  });
  resize();

  // ---------- リセット：満ち潮が潮だまりを洗い流す ----------

  let washT = -1;

  const startWash = () => {
    if (washT >= 0) {
      return;
    }
    washT = 0;
    for (const leaf of leaves) {
      leaf.fading = true;
    }
  };

  // 戻り値：[波の位置, 潮位の上乗せ]
  const updateWash = (dt) => {
    if (washT < 0) {
      return [0, 0];
    }
    washT += dt;
    const t = Math.min(washT / WASH_TIME, 1);
    const front = (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2) * 1.3;

    // 波の先端に沿って、水面を大きく揺らす
    for (let k = 0; k < 3; k++) {
      const y = Math.random() * view.h;
      const x = (1 - front - (y / view.h) * 0.4) / 0.6 * view.w;
      if (x >= 0 && x <= view.w) {
        addDrop([x, y], -1.1, 4.5);
      }
    }

    if (t >= 1) {
      washT = -1;
      nextEvent = clock + 1.5;
      firstEvent = true;
      return [0, 0];
    }
    return [Math.max(front, 1e-4), -0.05 * Math.sin(Math.PI * t)];
  };

  document.querySelector('[data-action="wash"]').addEventListener('click', startWash);

  // ---------- シーンの切り替えボタン ----------

  const buttons = [...document.querySelectorAll('[data-scene]')];
  const syncButtons = () => {
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scene === sceneKey)));
  };
  buttons.forEach((b) => b.addEventListener('click', () => {
    setScene(b.dataset.scene);
    syncButtons();
  }));
  syncButtons();

  // ---------- 毎フレーム ----------

  let last = performance.now();
  let rdCarry = 0;
  let waveCarry = 0;

  const frame = (now) => {
    // 成長の速さを描画のフレームレートから切り離す
    const dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    clock += dt;

    runEvents(dt);
    updateLeaves(dt);

    // 指を止めていても、触れている間は種を置き続ける
    for (const { p } of pointers.values()) {
      addSeg(p, p);
    }

    const [wash, surge] = updateWash(dt);
    const tide = TIDE_AMP * (0.5 - 0.5 * Math.cos((clock / TIDE_PERIOD) * Math.PI * 2)) + surge;
    writeFrame(clock, tide, wash);
    writeStamp();
    writeLeaves();
    writeRain();
    blendScene(dt);

    rdCarry += dt * RD_RATE;
    const rdSteps = Math.floor(rdCarry / 2) * 2;
    rdCarry -= rdSteps;
    waveCarry += dt * WAVE_RATE;
    const waveSteps = Math.floor(waveCarry / 2) * 2;
    waveCarry -= waveSteps;

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    if (segs.length || drops.length) {
      dispatch(pass, stampPipeline, sim.stampGroup);
    }
    runSteps(pass, reactPipeline, sim.reactGroups, rdSteps);
    runSteps(pass, wavePipeline, sim.waveGroups, waveSteps);
    pass.end();

    const render = encoder.beginRenderPass({
      colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    render.setPipeline(renderPipeline);
    render.setBindGroup(0, sim.renderGroup);
    render.draw(3);
    render.end();
    device.queue.submit([encoder.finish()]);

    // 使い終えた種と滴を片づける
    drops.length = 0;
    for (let i = segs.length - 1; i >= 0; i--) {
      segs[i].life -= dt;
      if (segs[i].life <= 0) {
        segs.splice(i, 1);
      }
    }

    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
};

main();
