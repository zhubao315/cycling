#!/usr/bin/env node
/**
 * ACTIVE 站点性能采集器（Playwright + Chromium, Node 版）。
 *
 * 采集 6 档视口（360/390/430/768/1024/1440）× 网络档（fast / slow-4g）：
 *   首屏：LCP / CLS / INP、首屏 JS / JSON 体积、首屏请求数、3D 请求数；
 *   交互：首次地图可交互、首次 3D 加载、年度分片逐个耗时（Resource Timing）。
 *
 * 用法：
 *   NODE_PATH=<dir containing playwright-core> node scripts/perf_baseline.mjs \
 *     --url <URL> --site <site> [--out docs/perf-baseline] [--theme dark] \
 *     [--nets fast,slow-4g] [--no-interact]
 *
 * 设计约束（对齐 ACTIVE 性能验收）：
 *   - 只测量、不修改站点数据或统计口径；所有指标来自真实浏览器；
 *   - 首屏快照在滚动到历史区之前截取，交互指标是「用户提出请求之后」的墙钟差；
 *   - 输出结构化 JSON，供 PERF_BASELINE 前后对比，禁止用 Lighthouse 分数替代。
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  if (name === 'no-interact') return true;
  return process.argv[i + 1];
};

const VIEWPORTS = [
  { name: '360', width: 360, height: 800 },
  { name: '390', width: 390, height: 844 },
  { name: '430', width: 430, height: 932 },
  { name: '768', width: 768, height: 1024 },
  { name: '1024', width: 1024, height: 800 },
  { name: '1440', width: 1440, height: 900 },
];

// Throughputs in bytes/s, applied via CDP so localhost is throttled too.
const NETS = {
  fast: null,
  'slow-4g': {
    latency: 170,
    downloadThroughput: 200_000,
    uploadThroughput: 96_000,
    offline: false,
  },
};

const OBSERVER_SCRIPT = `
(() => {
  window.__perf = { lcp: 0, cls: 0, inp: 0 };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__perf.lcp = Math.max(window.__perf.lcp, e.startTime);
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__perf.inp = Math.max(window.__perf.inp, e.duration);
    }).observe({ type: 'event', durationThreshold: 16 });
    // 首屏 CLS：在任何滚动/交互之前打点，衡量“落地那一刻”的稳定性；
    // 会话 CLS 单独记录（懒加载内容在滚动中展开本就会推移版面）。
    window.__markCls = () => { window.__perf.clsFirst = window.__perf.cls; };
  } catch (e) {}
})();
`;

const RESOURCE_SCRIPT = `
(() => {
  const rs = performance.getEntriesByType('resource');
  const nav = performance.getEntriesByType('navigation')[0] || {};
  let scriptBytes = 0, jsonBytes = 0, sceneBytes = 0;
  const details = [];
  for (const r of rs) {
    const size = r.transferSize || r.encodedBodySize || r.decodedBodySize || 0;
    const clean = r.name.split('?')[0];
    if (clean.endsWith('.js')) scriptBytes += size;
    if (clean.endsWith('.json')) jsonBytes += size;
    if (r.name.includes('/scenes/') || r.name.includes('.scene') || r.name.includes('loadScene')) sceneBytes += size;
    details.push({
      name: r.name.split('/').pop(),
      url: r.name,
      start: Math.round(r.startTime),
      end: Math.round(r.responseEnd || r.endTime || 0),
      size,
    });
  }
  return {
    resourceCount: rs.length,
    scriptBytes, jsonBytes, sceneBytes,
    sceneRequests: details.filter((d) => d.name.includes('scene')).length,
    jsonRequests: details.filter((d) => d.name.endsWith('.json')).length,
    domContentLoaded: nav.domContentLoadedEventEnd || 0,
    load: nav.loadEventEnd || 0,
    details,
  };
})();
`;

const shardMetrics = (details) => {
  const shards = details.filter((d) => d.url.includes('/yearly-activities/'));
  return {
    shard_requests: shards.length,
    shard_bytes: shards.reduce((n, s) => n + s.size, 0),
    shard_first_end_ms: Math.max(0, ...shards.map((s) => s.end)),
    shards: shards
      .sort((a, b) => a.start - b.start)
      .map((s) => ({ name: s.name, start_ms: s.start, end_ms: s.end, size: s.size })),
  };
};

const runInteractions = async (page) => {
  const result = {};
  await page.evaluate(
    "document.getElementById('explore')?.scrollIntoView({behavior:'instant',block:'start'})"
  );
  const t0 = await page.evaluate('performance.now()');
  try {
    await page.waitForSelector('#explore canvas', { timeout: 45000 });
    result.map_interactive_after_scroll_ms = Math.round(
      (await page.evaluate('performance.now()')) - t0
    );
  } catch {
    result.map_interactive_after_scroll_ms = null;
  }
  try {
    const row = page.locator('#explore table tbody tr').first();
    await row.waitFor({ timeout: 30000 });
    const t1 = await page.evaluate('performance.now()');
    await row.click();
    await page.waitForFunction(
      `() => performance.getEntriesByType('resource').some(
         (r) => r.name.includes('loadScene') || r.name.includes('.scene'))`,
      { timeout: 30000 }
    );
    result.scene_first_request_after_select_ms = Math.round(
      (await page.evaluate('performance.now()')) - t1
    );
  } catch {
    result.scene_first_request_after_select_ms = null;
  }
  return result;
};

const collectOne = async (browser, url, viewport, theme, net, interact) => {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: theme,
  });
  await context.addInitScript(
    `try{localStorage.setItem('zhubao315-theme','${theme}')}catch(e){}`
  );
  await context.addInitScript(OBSERVER_SCRIPT);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    if (NETS[net]) {
      const client = await context.newCDPSession(page);
      await client.send('Network.emulateNetworkConditions', NETS[net]);
    }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
    try {
      await page.waitForSelector('#profile-title', { timeout: 60000 });
    } catch {
      /* hero selector differs per site; volume metrics still valid */
    }
    await page.waitForTimeout(2000);
    await page.evaluate("window.__markCls && window.__markCls()");
    const first = await page.evaluate(RESOURCE_SCRIPT);
    const shard = shardMetrics(first.details);
    const interactions = interact ? await runInteractions(page) : {};
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(800);
    const perf = await page.evaluate('window.__perf || {}');
    const final = await page.evaluate(RESOURCE_SCRIPT);
    return {
      viewport: viewport.name,
      theme,
      net,
      title: await page.title(),
      lcp_ms: Math.round((perf.lcp || 0) * 10) / 10,
      cls: Math.round((perf.cls || 0) * 10000) / 10000,
      cls_first_screen: Math.round((perf.clsFirst ?? perf.cls ?? 0) * 10000) / 10000,
      inp_ms: Math.round((perf.inp || 0) * 10) / 10,
      dom_content_loaded_ms: Math.round(first.domContentLoaded * 10) / 10,
      load_ms: Math.round(first.load * 10) / 10,
      first_screen_request_count: first.resourceCount,
      first_screen_script_bytes: first.scriptBytes,
      first_screen_json_bytes: first.jsonBytes,
      first_screen_scene_bytes: first.sceneBytes,
      first_screen_scene_requests: first.sceneRequests,
      json_requests: first.jsonRequests,
      total_bytes_after_interactions: final.details.reduce((n, d) => n + d.size, 0),
      first_screen_top_resources: first.details
        .sort((a, b) => b.size - a.size)
        .slice(0, 8)
        .map(({ name, size }) => ({ name, size })),
      ...shard,
      ...interactions,
      page_errors: errors.slice(0, 5),
    };
  } finally {
    await context.close();
  }
};

const main = async () => {
  const url = arg('url', null);
  const site = arg('site', null);
  if (!url || !site) {
    console.error('usage: node scripts/perf_baseline.mjs --url <URL> --site <site> [--out dir] [--theme dark|light] [--nets fast,slow-4g] [--no-interact]');
    process.exit(2);
  }
  const out = arg('out', 'docs/perf-baseline');
  const theme = arg('theme', 'dark');
  const nets = arg('nets', 'fast').split(',');
  const interact = !arg('no-interact', false);

  fs.mkdirSync(out, { recursive: true });
  const results = [];
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  for (const viewport of VIEWPORTS) {
    for (const net of nets) {
      process.stdout.write(`[${site}] ${viewport.name} / ${theme} / ${net} ...\n`);
      results.push(await collectOne(browser, url, viewport, theme, net, interact));
    }
  }
  await browser.close();

  const payload = {
    site,
    url,
    theme,
    captured_at: new Date().toISOString(),
    tool: 'playwright-chromium (Node, playwright-core)',
    results,
  };
  const tag = theme === 'dark' ? site : `${site}-${theme}`;
  const file = path.join(out, `${tag}.json`);
  fs.writeFileSync(file, JSON.stringify(payload, null, 2) + '\n');
  console.log(`WROTE ${file}`);
  for (const r of results) {
    console.log(
      `  ${r.viewport.padStart(6)} ${r.net.padEnd(8)} ` +
        `LCP=${String(r.lcp_ms).padStart(7)}ms CLS首屏=${String(r.cls_first_screen).padEnd(7)} CLS会话=${r.cls.toFixed(4)} INP=${String(r.inp_ms).padStart(6)}ms ` +
        `JS=${(r.first_screen_script_bytes / 1024).toFixed(0).padStart(6)}KB ` +
        `JSON=${(r.first_screen_json_bytes / 1024).toFixed(0).padStart(5)}KB ` +
        `req=${String(r.first_screen_request_count).padStart(3)} ` +
        `shards=${String(r.shard_requests).padStart(2)} ` +
        `map=${r.map_interactive_after_scroll_ms} 3d=${r.scene_first_request_after_select_ms}`
    );
  }
};

main();
