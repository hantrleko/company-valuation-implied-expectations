import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const suppliedUrl = process.env.WORKBENCH_TEST_URL;
const url = suppliedUrl || 'http://127.0.0.1:4186/';
const artifacts = process.env.WORKBENCH_QA_OUTPUT;
const server = suppliedUrl ? null : spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4186', '--strictPort',
], { stdio: ['ignore', 'inherit', 'inherit'] });
let browser;

async function start() {
  for (let index = 0; index < 60; index++) {
    if (server && server.exitCode !== null) throw new Error(`Preview exited with ${server.exitCode}`);
    try { if ((await fetch(url)).ok) return; }
    catch { /* Wait for the local preview. */ }
    await delay(250);
  }
  throw new Error(`Preview unavailable at ${url}`);
}

async function openContext(viewport, isMobile = false) {
  const context = await browser.newContext({ viewport, isMobile, hasTouch: isMobile,
    acceptDownloads: true, timezoneId: 'America/New_York' });
  await context.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin
    ? route.continue() : route.abort());
  return context;
}

function recordErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return errors;
}

async function text(page, selector) {
  await page.getByText(selector, { exact: typeof selector === 'string' }).first().waitFor();
}

async function assertNoPageOverflow(page) {
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(width[0] <= width[1] + 1, `Page width ${width.join(' > ')}`);
}

async function capture(page, filename) {
  if (artifacts) await page.screenshot({ path: join(artifacts, filename), animations: 'disabled' });
}

async function choosePeriod(page, company, period) {
  await page.getByLabel('选择公司', { exact: true }).selectOption(company);
  await page.getByLabel('财报基准', { exact: true }).selectOption(period);
}

async function setFixedPrice(page, amount) {
  await page.getByLabel('价格来源', { exact: true }).selectOption('custom');
  const field = page.getByLabel('固定输入价格', { exact: true });
  await field.fill(String(amount));
  await field.press('Enter');
}

async function saveScenario(page, name, note) {
  await page.getByRole('button', { name: '保存场景', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '保存当前场景' });
  await dialog.getByLabel('场景名称', { exact: true }).fill(name);
  if (note) await dialog.getByLabel('研究判断（选填）', { exact: true }).fill(note);
  await dialog.getByRole('button', { name: '保存为新场景' }).click();
  await dialog.waitFor({ state: 'hidden' });
}

async function evidence(page, value, timestamp, correction) {
  await page.getByRole('button', { name: correction ? '追加更正' : '录入披露证据', exact: true }).click();
  await page.getByLabel('实际值（百万美元）').fill(String(value));
  await page.getByLabel('原始披露链接').fill('https://example.org/filing');
  await page.getByLabel(correction ? '更正披露时间（本地时区）' : '首次公开时间（本地时区）').fill(timestamp);
  if (correction) await page.getByLabel('更正原因').fill('合成验收记录更正');
  await page.getByRole('button', { name: correction ? '保存更正证据' : '保存证据并裁决' }).click();
}

try {
  await start();
  if (artifacts) await mkdir(artifacts, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.WORKBENCH_CHROMIUM || undefined,
    downloadsPath: artifacts ? join(artifacts, 'downloads') : undefined });
  const desktop = await openContext({ width: 1440, height: 900 });
  const page = await desktop.newPage();
  const errors = recordErrors(page);
  await page.goto(url);
  await page.getByRole('heading', { name: '特斯拉 / 估值工作台' }).waitFor();
  await text(page, /输入价格/);

  await choosePeriod(page, 'nvda', '2024-FY');
  const researchDate = page.getByLabel('研究日（美东）', { exact: true });
  await researchDate.fill('2024-02-21');
  await text(page, '所选财报版本在这一研究时点尚未公开。');
  await capture(page, '01-nvda-before-disclosure.png');
  await researchDate.fill('2024-02-22');
  await text(page, '$785.38');
  await page.getByRole('button', { name: '财报版本与价格', exact: true }).click();
  await text(page, /期末普通股 2,464 百万股/);
  await text(page, '采用');
  await capture(page, '02-nvda-original-report.png');
  await researchDate.fill('2025-02-27');
  await text(page, '$120.15');
  await text(page, /期末普通股 24,643 百万股/);
  await researchDate.fill('2024-02-23');
  await text(page, '此研究时点没有可用收盘价。');
  const legacyPage = await desktop.newPage();
  await legacyPage.goto(new URL('?ticker=nvda&base=2024-FY&priceMode=filing', url).toString());
  assert.equal(await legacyPage.getByLabel('研究日（美东）', { exact: true }).inputValue(), '');
  assert.equal(await legacyPage.getByLabel('价格来源', { exact: true }).inputValue(), 'filing');
  await legacyPage.close();

  await choosePeriod(page, 'tsla', '2024-FY');
  await setFixedPrice(page, 60);
  await page.getByRole('button', { name: '估值与预期', exact: true }).click();
  await page.getByRole('button', { name: '双公司对比', exact: true }).press('Enter');
  const peer = page.getByRole('dialog', { name: '双公司对比', exact: true });
  await peer.getByText('FY2024 营收同比', { exact: true }).waitFor();
  await peer.getByText('0.9%', { exact: true }).waitFor();
  await peer.getByText('125.9%', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), '双公司对比');
  await page.getByRole('button', { name: '查看同价组合', exact: true }).click();
  await page.getByRole('button', { name: '载入此组合' }).filter({ visible: true }).last().waitFor();
  await text(page, '每股回代误差');
  await capture(page, '03-same-price-combinations.png');

  await page.getByRole('button', { name: '经营与预测', exact: true }).click();
  await page.getByLabel('汽车销售预测毛利率（%）').fill('22');
  await page.getByRole('button', { name: '应用分部假设', exact: true }).click();
  await text(page, /分部驱动已参与估值/);
  await page.getByRole('button', { name: '撤销上一次调整' }).click();
  await text(page, /合并收入驱动正在生效/);
  await page.getByLabel('汽车销售预测毛利率（%）').fill('22');
  await page.getByRole('button', { name: '应用分部假设', exact: true }).click();
  await page.getByRole('button', { name: '情景预测', exact: true }).click();
  await page.getByRole('rowheader', { name: '汽车销售', exact: true }).waitFor();
  await page.getByRole('rowheader', { name: '汽车租赁', exact: true }).waitFor();
  await page.getByRole('button', { name: '经营驱动', exact: true }).click();
  await saveScenario(page, '原判断', '仅在用户选择时随链接分享的验收文字');
  await page.getByLabel('财报基准', { exact: true }).selectOption('2025-FY');
  await saveScenario(page, '财报更新后的判断');
  await page.getByRole('button', { name: '研究记录', exact: true }).click();
  await page.getByLabel('原估值报告').selectOption({ label: '原判断' });
  await page.getByLabel('新估值报告').selectOption({ label: '财报更新后的判断' });
  await text(page, '每股估值总变动');
  await capture(page, '04-valuation-revision.png');

  await page.clock.setFixedTime(new Date('2026-11-30T17:00:00Z'));
  await page.getByRole('button', { name: '创建预测', exact: true }).first().press('Enter');
  // The input is visible before the React effect attaches the selected valuation.
  await page.getByRole('button', { name: '查看草稿关联估值', exact: true }).waitFor();
  assert.equal(await page.getByLabel('预测指标', { exact: true }).inputValue(), '营业收入');
  await page.getByLabel('预测下限', { exact: true }).fill('90');
  await page.getByLabel('预测上限', { exact: true }).fill('110');
  await page.getByLabel('预测截止时间', { exact: true }).fill('2026-12-02T12:00');
  await page.getByRole('button', { name: '预览并冻结', exact: true }).press('Enter');
  await page.getByRole('button', { name: '确认冻结', exact: true }).press('Enter');
  await page.clock.setFixedTime(new Date('2026-12-05T17:00:00Z'));
  await evidence(page, 89, '2026-12-01T12:00');
  await text(page, '首次披露早于截止 · 不纳入裁决');
  await evidence(page, 100, '2026-12-03T12:00', true);
  await text(page, '首次披露早于截止 · 不纳入裁决');
  await text(page, /证据记录（2） · 当前值 100/);
  await page.getByText('版本信息', { exact: true }).click();
  await page.getByRole('button', { name: '查看关联估值原版', exact: true }).click();
  const report = page.getByRole('dialog', { name: '原版估值报告' });
  await report.getByRole('heading', { name: '财报更新后的判断' }).waitFor();
  const reportDownload = page.waitForEvent('download');
  await report.getByRole('button', { name: '原版 Markdown' }).click();
  const reportText = await readFile(await (await reportDownload).path(), 'utf8');
  assert.match(reportText, /基准 DCF \$\d/);
  assert.match(reportText, /股数及净债务日期 2025-12-31/);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: '经营与预测', exact: true }).click();
  await page.getByLabel('汽车销售预测毛利率（%）').fill('23.37');
  await page.getByRole('button', { name: '研究记录', exact: true }).click();
  const backupDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出工作区' }).click();
  const backup = await (await backupDownload).path();
  await page.getByLabel('已保存场景', { exact: true }).selectOption({ label: '原判断' });
  await report.waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '分享场景', exact: true }).click();
  const shareField = page.getByLabel('场景分享链接', { exact: true });
  const shared = () => shareField.inputValue().then(value => JSON.parse(new URL(value).searchParams.get('scenario')));
  assert.equal((await shared()).note, undefined);
  await page.getByLabel('在链接中包含研究判断').check();
  assert.match((await shared()).note, /仅在用户选择时/);
  await page.getByLabel('在链接中包含研究判断').uncheck();
  const shareUrl = await shareField.inputValue();
  await page.keyboard.press('Escape');
  const sharedPage = await desktop.newPage();
  await sharedPage.goto(shareUrl);
  await text(sharedPage, /分享时的原值/);
  await sharedPage.close();

  const industry = await desktop.newPage();
  const industryErrors = recordErrors(industry);
  await industry.goto(new URL('?ticker=nvda', url).toString());
  const industryDate = industry.getByLabel('研究日（美东）', { exact: true });
  await industryDate.fill('2026-11-30');
  const gap = industry.getByRole('button', { name: '核验股数', exact: true });
  await gap.press('Enter');
  const gapDialog = industry.getByRole('dialog', { name: '本期数据缺口', exact: true });
  await gapDialog.getByText('待核验 期末普通股数', { exact: true }).waitFor();
  await gapDialog.getByText('361,807', { exact: true }).waitFor();
  await gapDialog.getByRole('row', { name: /营业收入 293,680 293,681 -1/ }).waitFor();
  await capture(industry, '06-nvda-ttm-disclosure-gap.png');
  await industry.keyboard.press('Escape');
  assert.equal(await industry.evaluate(() => document.activeElement.textContent.trim()), '核验股数');
  await industry.getByRole('button', { name: '使用最新完整 TTM', exact: true }).click();
  assert.equal(await industry.getByLabel('财报基准', { exact: true }).inputValue(), 'TTM:2026-07-26');

  await choosePeriod(industry, 'amd', 'TTM:2026-09-26');
  await industryDate.fill('2026-11-20');
  await text(industry, '$424.39');
  await industry.getByRole('button', { name: '估值与预期', exact: true }).click();
  await industry.getByRole('button', { name: '双公司对比', exact: true }).click();
  const semiconductor = industry.getByRole('dialog', { name: '双公司对比', exact: true });
  await semiconductor.getByLabel('右侧公司', { exact: true }).selectOption('nvda');
  await semiconductor.getByRole('columnheader', { name: /NVDA TTM · 2026-07-26/ }).waitFor();
  await semiconductor.getByLabel('右侧公司', { exact: true }).selectOption('avgo');
  await semiconductor.getByLabel('右侧情景价格', { exact: true }).fill('200');
  await semiconductor.getByText(/共同研究时点 2026-11-20/).waitFor();
  await semiconductor.getByRole('columnheader', { name: /AMD TTM · 2026-09-26/ }).waitFor();
  await semiconductor.getByRole('columnheader', { name: /AVGO TTM · 2026-08-02/ }).waitFor();
  await semiconductor.getByText(/输入价 \$200\.00/).waitFor();
  await capture(industry, '07-semiconductor-comparison.png');
  await industry.keyboard.press('Escape');
  await saveScenario(industry, 'AMD 滚动估值');
  await industry.getByLabel('已保存场景', { exact: true }).selectOption({ label: 'AMD 滚动估值' });
  await industry.getByRole('dialog', { name: '原版估值报告' }).waitFor();
  await industry.keyboard.press('Escape');
  assert.deepEqual(industryErrors, []);
  await industry.close();

  const mobile = await openContext({ width: 390, height: 844 }, true);
  const phone = await mobile.newPage();
  const mobileErrors = recordErrors(phone);
  await phone.goto(url);
  for (const section of ['概览', '经营与预测', '估值与预期', '数据与证据', '研究记录']) {
    await phone.getByRole('button', { name: section, exact: true }).click();
    await assertNoPageOverflow(phone);
  }
  await phone.getByLabel('导入完整工作区').setInputFiles({
    name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"schema":2}'),
  });
  await text(phone, '工作区备份格式不符。');
  await phone.getByLabel('导入完整工作区').setInputFiles(backup);
  await phone.getByRole('button', { name: '确认合并备份' }).click();
  await text(phone, /已恢复 .* 项，当前版本已保留/);
  await text(phone, '首次披露早于截止 · 不纳入裁决');
  await text(phone, /证据记录（2） · 当前值 100/);
  await phone.getByRole('button', { name: '查看原版', exact: true }).first().click();
  await phone.getByRole('dialog', { name: '原版估值报告' }).waitFor();
  await phone.keyboard.press('Escape');

  await phone.getByRole('button', { name: '经营与预测', exact: true }).click();
  assert.equal(await phone.getByLabel('汽车销售预测毛利率（%）').inputValue(), '23.37');
  await phone.getByRole('button', { name: '概览', exact: true }).click();
  await phone.getByRole('button', { name: '调整估值假设', exact: true }).click();
  await phone.getByRole('dialog', { name: '调整估值假设' }).getByText('每股变化', { exact: true }).waitFor();
  const slider = phone.getByRole('dialog', { name: '调整估值假设' }).getByRole('slider').first();
  const apply = phone.getByRole('button', { name: '应用假设', exact: true });
  const previewLatency = performance.now();
  await slider.press('ArrowRight');
  await phone.waitForFunction(() => Array.from(document.querySelectorAll('dialog[open] button'))
    .some(button => button.textContent.trim() === '应用假设' && !button.disabled));
  console.log(`Mobile assumption preview, first keyboard change ${Math.round(performance.now() - previewLatency)} ms`);
  await capture(phone, '05-mobile-assumption-preview.png');
  await apply.press('Enter');
  await phone.keyboard.press('Escape');
  await choosePeriod(phone, 'avgo', '2025-FY');
  await phone.getByRole('button', { name: '经营与预测', exact: true }).click();
  await text(phone, '基础设施软件');
  await assertNoPageOverflow(phone);

  await page.getByRole('button', { name: '概览', exact: true }).click();
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await page.setViewportSize({ width: 820, height: 1000 });
  await assertNoPageOverflow(page);
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  assert.deepEqual(errors, []);
  assert.deepEqual(mobileErrors, []);
  console.log('Browser acceptance passed: NVDA TTM gap, AMD/AVGO comparison, historical versions, operating drivers, freeze/restore, keyboard, narrow and zoomed layouts.');
} finally {
  await browser?.close();
  server?.kill();
}
