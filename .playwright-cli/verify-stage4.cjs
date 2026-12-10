const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

function createSimplePdf(title, numPages) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj(''); // placeholder 1
  const pagesId = addObj('');   // placeholder 2
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const pageIds = [];
  for (let i = 1; i <= numPages; i++) {
    const contentText = `BT /F1 20 Tf 60 760 Td (${title} - Pagina ${i}) Tj ET`;
    const streamObj = `<< /Length ${Buffer.byteLength(contentText, 'utf8')} >>\nstream\n${contentText}\nendstream`;
    const contentId = addObj(streamObj);
    const pageObj = `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`;
    pageIds.push(addObj(pageObj));
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${numPages} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

(async () => {
  const dir = path.join(process.cwd(), '.playwright-cli');
  fs.mkdirSync(dir, { recursive: true });
  const alphaPath = path.join(dir, 'Livro Alpha.pdf');
  const betaPath = path.join(dir, 'Livro Beta.pdf');
  fs.writeFileSync(alphaPath, createSimplePdf('Livro Alpha', 3));
  fs.writeFileSync(betaPath, createSimplePdf('Livro Beta', 4));

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('WebSocket')) errors.push(`console.error: ${txt}`);
    }
  });

  await page.goto('http://localhost:3000', { waitUntil: 'networkidle' });

  // 1. Import 2 PDFs
  const fileInput = page.locator('[data-testid="pdf-file-input"]');
  await fileInput.setInputFiles([alphaPath, betaPath]);
  await page.waitForSelector('text=Livro Alpha', { timeout: 15000 });
  await page.waitForSelector('text=Livro Beta', { timeout: 15000 });
  console.log('Step 1 OK: Imported Livro Alpha & Livro Beta');

  // 2. Open Livro Alpha
  await page.locator('article', { hasText: 'Livro Alpha' }).first().locator('button[title="Livro Alpha"]').first().click();
  await page.waitForSelector('[data-testid="reader-pane-A"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="split-screen-btn"]');
  console.log('Step 2 OK: Opened Livro Alpha in Painel A');

  // 3. Open Split Screen -> Livro Beta in Painel B
  await page.locator('[data-testid="split-screen-btn"]').click();
  await page.locator('[data-testid^="split-pick-"]', { hasText: 'Livro Beta' }).click();
  await page.waitForSelector('[data-testid="reader-pane-B"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="split-divider"]');
  console.log('Step 3 OK: Opened Livro Beta in Painel B with split divider');

  // Wait for both PDFs ready
  await page.waitForSelector('[data-testid="pane-scroll-A"] [data-band-page="1"]');
  await page.waitForSelector('[data-testid="pane-scroll-B"] [data-band-page="1"]');

  // 4. Independent zoom, viewMode, pagination, annotationMode
  await page.locator('[data-testid="reader-pane-B"]').click({ position: { x: 40, y: 80 } });
  await page.getByRole('button', { name: 'Próxima página' }).click();
  await page.waitForFunction(() => {
    const hdrB = document.querySelector('[data-testid="pane-header-B"]');
    return hdrB && hdrB.textContent && hdrB.textContent.includes('p. 2/4');
  });
  const hdrAText = await page.locator('[data-testid="pane-header-A"]').textContent();
  if (!hdrAText || !hdrAText.includes('p. 1/3')) {
    throw new Error(`Painel A mudou inesperadamente: ${hdrAText}`);
  }
  await page.getByRole('button', { name: 'Aumentar zoom' }).click();
  await page.getByRole('button', { name: 'Modo de anotação' }).click();
  await page.waitForSelector('[data-testid="pane-scroll-B"] [data-testid="annotation-canvas-2"]');
  // Painel A should still have annotationMode OFF
  const aCanvases = await page.locator('[data-testid="pane-scroll-A"] [data-testid^="annotation-canvas-"]').count();
  if (aCanvases !== 0) {
    throw new Error(`Painel A ativou anotacao quando deveria estar independente: ${aCanvases}`);
  }
  console.log('Step 4 OK: Independent pagination, zoom, and annotationMode across panes');

  // 5. Drag divider + double-click reset
  const divider = page.locator('[data-testid="split-divider"]');
  const dBox = await divider.boundingBox();
  await page.mouse.move(dBox.x + dBox.width / 2, dBox.y + dBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dBox.x + 120, dBox.y + dBox.height / 2, { steps: 5 });
  await page.mouse.up();
  const valAfterDrag = Number(await divider.getAttribute('aria-valuenow'));
  if (!(valAfterDrag > 52)) {
    throw new Error(`Divisor nao ajustou proporcao ao arrastar: ${valAfterDrag}`);
  }
  await divider.dblclick();
  const valAfterReset = Number(await divider.getAttribute('aria-valuenow'));
  if (valAfterReset !== 50) {
    throw new Error(`Duplo clique nao centralizou divisor: ${valAfterReset}`);
  }
  console.log('Step 5 OK: Divider drag and double-click reset work');

  // 6. Enable annotationMode in Painel A, create text blocks in A (p.1 right margin) and B (p.2 left margin), link across divider
  await page.locator('[data-testid="reader-pane-A"]').click({ position: { x: 40, y: 80 } });
  await page.getByRole('button', { name: 'Modo de anotação' }).click();
  await page.waitForSelector('[data-testid="pane-scroll-A"] [data-testid="annotation-canvas-1"]');
  // Also set both panes to 60% or Largura so margins fit nicely and scroll horizontally cleanly
  await page.getByRole('button', { name: 'Texto', exact: true }).click();

  // Scroll Painel A right to expose right margin of p.1, and create a text block
  await page.evaluate(() => {
    const scA = document.querySelector('[data-testid="pane-scroll-A"]');
    if (scA) scA.scrollLeft = scA.scrollWidth;
    const scB = document.querySelector('[data-testid="pane-scroll-B"]');
    if (scB) scB.scrollLeft = 0;
  });
  await page.waitForTimeout(150);

  const canvasA = page.locator('[data-testid="pane-scroll-A"] [data-testid="annotation-canvas-1"]');
  const boxA = await canvasA.boundingBox();
  await page.mouse.click(boxA.x + boxA.width - 70, boxA.y + 120);
  await page.waitForSelector('[data-testid="pane-scroll-A"] [data-testid^="margin-block-"]');
  await page.keyboard.type('Nota Alpha p1');
  await page.locator('[data-testid="pane-header-A"]').click();

  // Create block in Painel B p.2 left margin
  await page.locator('[data-testid="pane-header-B"]').click();
  await page.waitForTimeout(100);
  const canvasB = page.locator('[data-testid="pane-scroll-B"] [data-testid="annotation-canvas-2"]');
  const boxB = await canvasB.boundingBox();
  await page.mouse.click(boxB.x + 70, boxB.y + 120);
  await page.waitForSelector('[data-testid="pane-scroll-B"] [data-band-page="2"] [data-testid^="margin-block-"]');
  await page.keyboard.type('Nota Beta p2');
  await page.locator('[data-testid="pane-header-B"]').click();

  // Ensure Painel A right margin & Painel B left margin are visible inside their viewports
  await page.evaluate(() => {
    const scA = document.querySelector('[data-testid="pane-scroll-A"]');
    if (scA) scA.scrollLeft = scA.scrollWidth;
    const scB = document.querySelector('[data-testid="pane-scroll-B"]');
    if (scB) scB.scrollLeft = 0;
  });
  await page.waitForTimeout(150);

  // Switch to Mover so handles are interactive cleanly
  await page.getByRole('button', { name: 'Mover', exact: true }).click();
  const blockA = page.locator('[data-testid="pane-scroll-A"] [data-band-page="1"] [data-testid^="margin-block-"]').first();
  const blockB = page.locator('[data-testid="pane-scroll-B"] [data-band-page="2"] [data-testid^="margin-block-"]').first();
  const blockAId = await blockA.getAttribute('data-block-id');
  const blockBId = await blockB.getAttribute('data-block-id');

  await blockA.click();
  const handleA = page.locator(`[data-testid="connect-handle-${blockAId}-right"]`);
  const hBox = await handleA.boundingBox();
  const bTargetBox = await blockB.boundingBox();

  await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(bTargetBox.x + bTargetBox.width / 2, bTargetBox.y + bTargetBox.height / 2, { steps: 10 });
  await page.mouse.up();

  await page.waitForSelector('[data-testid="split-link-overlay"] [data-testid^="link-curve-"]', { timeout: 10000 });
  const linkCount = await page.locator('[data-testid="split-link-overlay"] [data-testid^="link-curve-"]').count();
  if (linkCount < 1) {
    throw new Error('Curva cruzada nao foi criada entre Painel A e Painel B');
  }

  // Edit cross-book link label and color
  await page.getByLabel('Rótulo da ligação').fill('Conceito paralelo');
  await page.getByRole('button', { name: 'Cor da ligação Azul' }).click();
  await page.waitForSelector('[data-testid="split-link-overlay"] button:has-text("Conceito paralelo")');
  await page.screenshot({ path: path.join(dir, 'stage4-split-link.png') });
  console.log('Step 6 OK: Cross-book Bezier link created, labeled, colored, and screenshotted');

  // 7. Navigate Painel B to page 4 -> curve hides, Painel A shows offscreen jump badge -> Livro Beta · p.2
  await page.locator('[data-testid="pane-header-B"]').click();
  await page.getByRole('button', { name: 'Próxima página' }).click();
  await page.getByRole('button', { name: 'Próxima página' }).click();
  await page.waitForFunction(() => {
    const hdrB = document.querySelector('[data-testid="pane-header-B"]');
    return hdrB && hdrB.textContent && hdrB.textContent.includes('p. 4/4');
  });
  await page.waitForTimeout(200);
  const visibleCurvesOnP4 = await page.locator('[data-testid="split-link-overlay"] [data-testid^="link-curve-"]').count();
  if (visibleCurvesOnP4 !== 0) {
    throw new Error(`Curva cruzada deveria sumir quando p.2 do Painel B sai da tela, mas restaram: ${visibleCurvesOnP4}`);
  }
  const badgeInA = blockA.locator('[data-testid^="jump-badge-"]');
  await badgeInA.waitFor({ state: 'visible', timeout: 5000 });
  const badgeText = await badgeInA.textContent();
  if (!badgeText || !badgeText.includes('Livro Beta') || !badgeText.includes('p.2')) {
    throw new Error(`Texto do badge incorreto: ${badgeText}`);
  }
  await page.screenshot({ path: path.join(dir, 'stage4-offscreen-badge.png') });
  console.log('Step 7 OK: Offscreen jump badge shown on Painel A block');

  // 8. Close split screen -> Painel B disappears, badge stays visible on Painel A
  await page.locator('[data-testid="close-split-btn"]').click();
  await page.waitForSelector('[data-testid="reader-pane-B"]', { state: 'detached' });
  await badgeInA.waitFor({ state: 'visible' });
  console.log('Step 8 OK: Closed split screen while retaining closed-book jump badge');

  // 9. Click jump badge while Livro Beta is closed (saved on p.4) -> opens Painel B and jumps directly to p.2 + highlights blockB
  await badgeInA.click();
  await page.waitForSelector('[data-testid="reader-pane-B"]', { timeout: 15000 });
  await page.waitForFunction(() => {
    const hdrB = document.querySelector('[data-testid="pane-header-B"]');
    return hdrB && hdrB.textContent && hdrB.textContent.includes('p. 2/4');
  }, { timeout: 15000 });
  await page.waitForSelector(`[data-testid="pane-scroll-B"] [data-block-id="${blockBId}"]`, { timeout: 10000 });
  // Ensure curve re-renders once scrolled horizontally into view
  await page.evaluate(() => {
    const scA = document.querySelector('[data-testid="pane-scroll-A"]');
    if (scA) scA.scrollLeft = scA.scrollWidth;
    const scB = document.querySelector('[data-testid="pane-scroll-B"]');
    if (scB) scB.scrollLeft = 0;
  });
  await page.waitForSelector('[data-testid="split-link-overlay"] [data-testid^="link-curve-"]', { timeout: 10000 });
  console.log('Step 9 OK: Jump badge reopened Livro Beta in Painel B directly on p.2 with curve visible');

  // 10. Reload page and verify split screen, divider ratio, and cross-book link persist in IndexedDB
  await page.waitForTimeout(450); // allow 350ms debounced readingState persistence
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('text=Livro Alpha', { timeout: 15000 });
  await page.locator('article', { hasText: 'Livro Alpha' }).first().locator('button[title="Livro Alpha"]').first().click();
  await page.waitForSelector('[data-testid="reader-pane-A"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="reader-pane-B"]', { timeout: 15000 });
  await page.waitForFunction(() => {
    const hdrB = document.querySelector('[data-testid="pane-header-B"]');
    return hdrB && hdrB.textContent && hdrB.textContent.includes('p. 2/4');
  }, { timeout: 15000 });
  await page.waitForSelector(`[data-testid="pane-scroll-A"] [data-block-id="${blockAId}"]`, { timeout: 15000 });
  await page.waitForSelector(`[data-testid="pane-scroll-B"] [data-block-id="${blockBId}"]`, { timeout: 15000 });
  await page.evaluate(() => {
    const scA = document.querySelector('[data-testid="pane-scroll-A"]');
    if (scA) scA.scrollLeft = scA.scrollWidth;
    const scB = document.querySelector('[data-testid="pane-scroll-B"]');
    if (scB) scB.scrollLeft = 0;
  });
  await page.waitForSelector('[data-testid="split-link-overlay"] [data-testid^="link-curve-"]', { timeout: 15000 });
  const reloadedLabel = await page.locator('[data-testid="split-link-overlay"] button:has-text("Conceito paralelo")').count();
  if (reloadedLabel !== 1) {
    throw new Error(`Rotulo da ligacao cruzada nao persistiu apos reload: ${reloadedLabel}`);
  }
  console.log('Step 10 OK: Split screen and cross-book link persisted across reload');

  // 11. Bonus check: Swap panes & close Painel B
  await page.getByRole('button', { name: 'Trocar livros entre painéis' }).click();
  await page.waitForFunction(() => {
    const hdrA = document.querySelector('[data-testid="pane-header-A"]');
    const hdrB = document.querySelector('[data-testid="pane-header-B"]');
    return (
      hdrA?.textContent?.includes('Livro Beta') &&
      hdrB?.textContent?.includes('Livro Alpha')
    );
  }, { timeout: 15000 });
  console.log('Step 11 OK: Swap panes (Painel A <-> Painel B) works');

  if (errors.length > 0) {
    throw new Error(`Browser errors detected: ${JSON.stringify(errors)}`);
  }
  console.log('Browser errors:', errors);
  console.log('ALL STAGE 4 E2E CHECKS PASSED');
  await browser.close();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
