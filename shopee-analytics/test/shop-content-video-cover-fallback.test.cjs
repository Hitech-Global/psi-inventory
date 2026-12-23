'use strict';

/**
 * 视频表现 · 白场封面兜底。
 *
 * 平台封面取视频首帧：视频从白场淡入时封面是一张纯白图（图片能正常加载，
 * onerror 不触发），看起来像「封面信息丢失」。这里锁住：
 *   1. 封面缩略图带上视频地址与跨域属性，才允许读像素 / 抽帧；
 *   2. 近白封面检测 → 从视频中段抽帧（白场则换时间点重试）→ 缓存 → 替换；
 *   3. 抽帧失败露出占位提示，正常封面不动；渲染视频表后自动执行。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'web/shop-content-ui-v1.js'), 'utf8');

const BLOCK_START = page.indexOf('  function thumbCell(row) {');
const BLOCK_END = page.indexOf('  /** 稳定地把一段文本映射成 0–359 的色相');
assert.ok(BLOCK_START > 0 && BLOCK_END > BLOCK_START, '应能定位封面渲染与兜底代码');
const COVER_BLOCK = page.slice(BLOCK_START, BLOCK_END);

function makeClassList() {
  const set = new Set();
  return {
    add(...names) { names.forEach(name => set.add(name)); },
    remove(...names) { names.forEach(name => set.delete(name)); },
    contains(name) { return set.has(name); },
  };
}

function makeNode() {
  return { style: {}, attrs: {}, classList: makeClassList(), dataset: {}, addEventListener() {}, getAttribute() { return null; } };
}

/**
 * 搭一个最小可用的浏览器桩：
 *   - 图片：nearWhiteShare 读取 __white 决定近白占比；
 *   - 画布：drawImage 记住来源，getImageData 按来源给全白或彩色像素；
 *   - 视频：加载 metadata 后触发 seeked，currentTime < 1.5s 时画面仍是白场。
 */
function createEnv({ videoError = false, readyState = 'complete' } = {}) {
  const store = new Map();
  const counts = { video: 0, canvas: 0, appended: 0 };
  const pending = [];
  const later = fn => { pending.push(fn); };

  const canvasContext = {
    canvas: null,
    drawImage(source) {
      this.canvas.__source = source;
    },
    getImageData() {
      const source = this.canvas.__source;
      const white = source && (source.__white === true || (source.__isVideo && source.currentTime < 1.5));
      const data = new Uint8ClampedArray(4 * 4 * 4);
      for (let i = 0; i < data.length; i += 4) {
        const value = white ? 255 : 40;
        data[i] = value; data[i + 1] = value; data[i + 2] = value; data[i + 3] = 255;
      }
      return { data };
    },
  };

  function makeCanvas() {
    counts.canvas += 1;
    const canvas = {
      width: 0, height: 0, __source: null, __white: false,
      getContext() { canvasContext.canvas = canvas; return canvasContext; },
      toDataURL(kind) {
        const source = canvas.__source;
        const white = source && (source.__white === true || (source.__isVideo && source.currentTime < 1.5));
        canvas.__white = Boolean(white);
        return `data:image/jpeg;base64,MOCK${canvas.width}x${canvas.height}`;
      },
    };
    return canvas;
  }

  function makeVideo() {
    counts.video += 1;
    const handlers = {};
    const fire = type => { (handlers[type] || []).slice().forEach(fn => fn({ type })); };
    let current = 0;
    const video = {
      __isVideo: true,
      style: {}, attrs: {},
      videoWidth: 240, videoHeight: 427, duration: 5.5, readyState: 4, preload: '',
      addEventListener(type, fn) { (handlers[type] || (handlers[type] = [])).push(fn); },
      setAttribute(name, value) { this.attrs[name] = String(value); },
      removeAttribute() {}, load() {}, remove() {},
      get currentTime() { return current; },
      set currentTime(value) {
        current = Number(value);
        later(() => fire('seeked'));
      },
    };
    Object.defineProperty(video, 'src', {
      get() { return video._src || ''; },
      set(value) {
        video._src = value;
        later(() => {
          if (videoError) { fire('error'); return; }
          video.readyState = 1;
          fire('loadedmetadata');
        });
      },
    });
    return video;
  }

  const document = {
    readyState,
    body: { appendChild() { counts.appended += 1; } },
    createElement(tag) {
      if (tag === 'canvas') return makeCanvas();
      if (tag === 'video') return makeVideo();
      return makeNode();
    },
  };
  const window = {
    localStorage: {
      getItem(key) { return store.has(key) ? store.get(key) : null; },
      setItem(key, value) { store.set(key, String(value)); },
    },
    addEventListener() {},
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }
  function safeHttpUrl(value) {
    const text = String(value == null ? '' : value).trim();
    return /^https?:\/\//i.test(text) ? text : '';
  }

  const sandbox = { window, document, escapeHtml, safeHttpUrl, console, setTimeout, clearTimeout, Date, Math, Promise, Map };
  vm.createContext(sandbox);
  vm.runInContext(COVER_BLOCK, sandbox, { filename: 'shop-content-ui-v1.js' });
  const flush = async (ms = 40) => {
    for (let round = 0; round < 20; round += 1) {
      while (pending.length) pending.shift()();
      await new Promise(resolve => setTimeout(resolve, ms / 20));
    }
  };
  return { sandbox, window, document, store, counts, flush };
}

function makeImage({ src, white = true }) {
  return {
    src,
    complete: true,
    naturalWidth: 240,
    alt: '',
    __white: white,
    dataset: {},
    classList: makeClassList(),
    _attrs: {},
    getAttribute(name) { return name === 'src' ? this.src : (this._attrs[name] || null); },
    setAttribute(name, value) { this._attrs[name] = String(value); },
    addEventListener() {},
  };
}

test('封面缩略图带跨域与视频地址；非法视频地址不带兜底属性', () => {
  const { sandbox } = createEnv();
  const html = sandbox.thumbCell({
    title: '白场视频', coverImageUrl: 'https://img.example/white.jpg?v=1&x=2',
    videoUrl: 'https://vod.example/v.mp4?t=1',
  });
  assert.match(html, /<img class="content-thumb" src="https:\/\/img\.example\/white\.jpg\?v=1&amp;x=2" crossorigin="anonymous" data-video-url="https:\/\/vod\.example\/v\.mp4\?t=1" alt="白场视频"[^>]*onerror="this\.classList\.add\('content-thumb--failed'\)"><\/a>/);
  const noVideo = sandbox.thumbCell({ title: '无视频链接', coverImageUrl: 'https://img.example/c.jpg' });
  assert.ok(!noVideo.includes('data-video-url'), '没有视频地址就不挂兜底属性');
  assert.ok(noVideo.includes('crossorigin') === false);
  const unsafe = sandbox.thumbCell({ title: 'x', coverImageUrl: 'https://img.example/c.jpg', videoUrl: 'javascript:alert(1)' });
  assert.ok(!unsafe.includes('data-video-url'), '非 http(s) 视频地址忽略');
  const noCover = sandbox.thumbCell({ title: '缺封面', coverImageUrl: null, videoUrl: 'https://vod.example/v.mp4' });
  assert.match(noCover, /content-thumb--empty[^>]*>暂无封面<\/span>/);
});

test('近白色封面：跳过白场帧，抽出可用画面替换并写入缓存', async () => {
  const env = createEnv();
  const { sandbox, store, counts } = env;
  const img = makeImage({ src: 'https://img.example/white.jpg', white: true });
  img.setAttribute('data-video-url', 'https://vod.example/v.mp4');
  sandbox.upgradeVideoCover(img);
  await env.flush(80);
  assert.ok(img.src.startsWith('data:image/jpeg;base64,MOCK'), '封面应替换为抽出的视频帧');
  assert.ok(img.classList.contains('content-thumb--frame'));
  assert.ok(!img.classList.contains('content-thumb--failed'));
  assert.ok(counts.canvas >= 3, '至少经历封面检测 + 两次抽帧检查');
  assert.equal(store.size, 1, '抽帧结果写入 localStorage 缓存');
  assert.ok([...store.values()][0].startsWith('data:image/jpeg;base64,MOCK'));
});

test('正常彩色封面不动：不创建视频、不写缓存', async () => {
  const env = createEnv();
  const img = makeImage({ src: 'https://img.example/color.jpg', white: false });
  img.setAttribute('data-video-url', 'https://vod.example/v.mp4');
  env.sandbox.upgradeVideoCover(img);
  await env.flush(60);
  assert.equal(img.src, 'https://img.example/color.jpg');
  assert.equal(env.counts.video, 0);
  assert.equal(env.store.size, 0);
  assert.ok(!img.classList.contains('content-thumb--frame'));
});

test('同一浏览器再次渲染直接命中缓存：同步换图且不重复抽视频', async () => {
  const env = createEnv();
  const first = makeImage({ src: 'https://img.example/white.jpg', white: true });
  first.setAttribute('data-video-url', 'https://vod.example/v.mp4');
  env.sandbox.upgradeVideoCover(first);
  await env.flush(80);
  assert.equal(env.counts.video, 1);
  const videosAfterFirst = env.counts.video;
  const second = makeImage({ src: 'https://img.example/white.jpg', white: true });
  second.setAttribute('data-video-url', 'https://vod.example/v.mp4');
  env.sandbox.upgradeVideoCover(second);
  assert.equal(second.src, first.src, '缓存命中时同步完成替换，不等网络');
  assert.equal(env.counts.video, videosAfterFirst, '命中缓存不再创建 video');
});

test('抽帧失败：露出占位提示，不写缓存也不留纯白块', async () => {
  const env = createEnv({ videoError: true });
  const img = makeImage({ src: 'https://img.example/white.jpg', white: true });
  img.setAttribute('data-video-url', 'https://vod.example/broken.mp4');
  env.sandbox.upgradeVideoCover(img);
  await env.flush(80);
  assert.ok(img.classList.contains('content-thumb--failed'), '失败时加 failed 类露出占位');
  assert.equal(img.src, 'https://img.example/white.jpg');
  assert.equal(env.store.size, 0);
});

test('渲染管线接线：视频表渲染后执行封面兜底，其它表不受影响', () => {
  assert.match(page, /const fallbackAttrs = videoUrl/, '缩略图带 videoUrl 兜底属性');
  assert.match(page, /if \(name === 'videos'\) upgradeVideoCovers\(body\);/);
  assert.match(page, /const images = body\.querySelectorAll\('img\.content-thumb\[data-video-url\]'\);/);
  assert.match(page, /const share = nearWhiteShare\(img\);[\s\S]{0,120}share >= 0\.9/, '近白阈值 0.9');
  assert.match(page, /const ratios = \[0\.18, 0\.35, 0\.55\]/, '白场重试时间点');
  assert.match(page, /document\.readyState === 'complete'/, '等页面加载完成再 seek 视频');
});
