/**
 * Bisik Ledger: Sculptural 3D Financial Filing Prism (Luxury Espresso & Ivory Palette)
 * Floating architectural planes on Deep Espresso (#1A1411):
 *   Top plane    : Promotional / Draft Sheet (Warm Ivory glass)
 *   Middle plane : L2 ML Risk Calibration Lens (Warm Terracotta)
 *   Bottom plane : Official Audited Filing (Soft Mint Emerald)
 * Smooth 360-degree drag inertia, scroll-linked elevation, live Terracotta -> Mint
 * reconciliation beams, zero-overlap margin tags, and reduced-motion pausing.
 */

export function createFinancialVault3D(canvas) {
  if (!canvas) return { setAuditState() {}, destroy() {} };
  const ctx = canvas.getContext("2d");
  if (!ctx) return { setAuditState() {}, destroy() {} };

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  const state = {
    rotY: -0.44,
    rotX: 0.40,
    velY: 0,
    velX: 0,
    scrollTilt: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
    time: 0,
    integrityScore: 19,
    conflicts: [
      { label: "Revenue", status: "conflict" },
      { label: "Margin", status: "conflict" },
      { label: "Debt", status: "conflict" },
      { label: "Risk", status: "conflict" }
    ],
    raf: null,
    paused: false
  };

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(260, Math.round(rect.width));
    const h = Math.max(220, Math.round(rect.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  }

  function rotate3D(p, rx, ry) {
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const x1 = p.x * cy - p.z * sy;
    const z1 = p.x * sy + p.z * cy;
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const y2 = p.y * cx - z1 * sx;
    const z2 = p.y * sx + z1 * cx;
    return { x: x1, y: y2, z: z2 };
  }

  function project(p, cx, cy, scale) {
    const fov = 5.6;
    const dist = fov / (fov + p.z * 0.56);
    return { x: cx + p.x * scale * dist, y: cy + p.y * scale * dist, z: p.z, s: dist };
  }

  function drawPlane(yLevel, rx, ry, cx, cy, scale, opts, isCompact) {
    const half = 1.14;
    const corners = [
      { x: -half, y: yLevel, z: -half },
      { x: half, y: yLevel, z: -half },
      { x: half, y: yLevel, z: half },
      { x: -half, y: yLevel, z: half }
    ].map((pt) => project(rotate3D(pt, rx, ry), cx, cy, scale));

    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
    ctx.closePath();
    ctx.fillStyle = opts.fill;
    ctx.fill();
    ctx.lineWidth = 1.15;
    ctx.strokeStyle = opts.stroke;
    ctx.stroke();

    // Fine architectural ledger hairlines across each glass sheet
    ctx.beginPath();
    for (let g = -0.57; g <= 0.58; g += 0.57) {
      const a1 = project(rotate3D({ x: g, y: yLevel, z: -half }, rx, ry), cx, cy, scale);
      const a2 = project(rotate3D({ x: g, y: yLevel, z: half }, rx, ry), cx, cy, scale);
      ctx.moveTo(a1.x, a1.y); ctx.lineTo(a2.x, a2.y);
      const b1 = project(rotate3D({ x: -half, y: yLevel, z: g }, rx, ry), cx, cy, scale);
      const b2 = project(rotate3D({ x: half, y: yLevel, z: g }, rx, ry), cx, cy, scale);
      ctx.moveTo(b1.x, b1.y); ctx.lineTo(b2.x, b2.y);
    }
    ctx.strokeStyle = opts.grid;
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // Clean typographic callout along left margin (zero pill slop, pure hairline leader!)
    let leftMost = corners[0];
    for (const c of corners) if (c.x < leftMost.x) leftMost = c;
    const tagX = isCompact ? 8 : 16;
    const textW = isCompact ? 76 : 98;
    const tagY = leftMost.y;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(tagX + textW, tagY);
    ctx.lineTo(leftMost.x - 6, leftMost.y);
    ctx.strokeStyle = opts.leader;
    ctx.lineWidth = 0.9;
    ctx.setLineDash([2, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = `500 ${isCompact ? 10 : 11.5}px "JetBrains Mono", monospace`;
    ctx.fillStyle = opts.textColor;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(opts.label, tagX, tagY);
    ctx.restore();
  }

  function drawFrame() {
    const { w, h } = resize();
    ctx.clearRect(0, 0, w, h);

    const isCompact = w < 440;
    const cx = w * (isCompact ? 0.62 : 0.56);
    const cy = h * 0.53;
    const scale = Math.min(w * (isCompact ? 0.58 : 0.68), h) * 0.31;

    const rx = Math.max(0.20, Math.min(0.76, state.rotX + state.scrollTilt));
    const ry = state.rotY;
    const isHealthy = state.integrityScore >= 85;

    // 4 Corner Vertical Architectural Guides
    const colPos = [
      { x: -1.14, z: -1.14 }, { x: 1.14, z: -1.14 },
      { x: 1.14, z: 1.14 }, { x: -1.14, z: 1.14 }
    ];
    ctx.strokeStyle = "rgba(246, 243, 236, 0.14)";
    ctx.lineWidth = 0.9;
    ctx.setLineDash([2, 4]);
    for (const cp of colPos) {
      const top = project(rotate3D({ x: cp.x, y: -0.74, z: cp.z }, rx, ry), cx, cy, scale);
      const bot = project(rotate3D({ x: cp.x, y: 0.74, z: cp.z }, rx, ry), cx, cy, scale);
      ctx.beginPath();
      ctx.moveTo(top.x, top.y);
      ctx.lineTo(bot.x, bot.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 3 Architectural Translucent Planes (Bottom -> Mid -> Top)
    drawPlane(0.74, rx, ry, cx, cy, scale, {
      fill: "rgba(184, 245, 212, 0.08)",
      stroke: "rgba(184, 245, 212, 0.45)",
      grid: "rgba(184, 245, 212, 0.10)",
      leader: "rgba(184, 245, 212, 0.36)",
      textColor: "#B8F5D4",
      label: isCompact ? "03 Filing" : "03 Official"
    }, isCompact);

    drawPlane(0.0, rx, ry, cx, cy, scale, {
      fill: "rgba(224, 90, 43, 0.09)",
      stroke: "rgba(224, 90, 43, 0.52)",
      grid: "rgba(224, 90, 43, 0.11)",
      leader: "rgba(224, 90, 43, 0.40)",
      textColor: "#FFB8A3",
      label: isCompact ? "02 L2 AI" : "02 L2 model"
    }, isCompact);

    drawPlane(-0.74, rx, ry, cx, cy, scale, {
      fill: "rgba(246, 243, 236, 0.07)",
      stroke: "rgba(246, 243, 236, 0.36)",
      grid: "rgba(246, 243, 236, 0.09)",
      leader: "rgba(246, 243, 236, 0.32)",
      textColor: "#F6F3EC",
      label: isCompact ? "01 Draft" : "01 Sales deck"
    }, isCompact);

    // 4 Data-Bound Reconciliation Beams
    const slots = [
      { x: -0.66, z: -0.54 },
      { x: 0.66, z: -0.52 },
      { x: -0.62, z: 0.58 },
      { x: 0.64, z: 0.56 }
    ];
    const nodes = slots.map((sl, i) => {
      const item = state.conflicts[i] || { label: `Check ${i + 1}`, status: "verified" };
      const top3 = rotate3D({ x: sl.x, y: -0.74, z: sl.z }, rx, ry);
      const mid3 = rotate3D({ x: sl.x, y: 0.0, z: sl.z }, rx, ry);
      const bot3 = rotate3D({ x: sl.x, y: 0.74, z: sl.z }, rx, ry);
      return {
        item,
        depth: mid3.z,
        top: project(top3, cx, cy, scale),
        mid: project(mid3, cx, cy, scale),
        bot: project(bot3, cx, cy, scale)
      };
    });
    nodes.sort((a, b) => b.depth - a.depth);

    for (const nd of nodes) {
      const isConflict = nd.item.status === "conflict";
      const topCol = isConflict ? "#E05A2B" : "#4ADE80";

      const grad = ctx.createLinearGradient(nd.top.x, nd.top.y, nd.bot.x, nd.bot.y);
      grad.addColorStop(0, topCol);
      grad.addColorStop(0.5, isConflict ? "#FFB8A3" : "#B8F5D4");
      grad.addColorStop(1, "#B8F5D4");

      ctx.beginPath();
      ctx.moveTo(nd.top.x, nd.top.y);
      ctx.lineTo(nd.bot.x, nd.bot.y);
      ctx.strokeStyle = grad;
      ctx.lineWidth = isConflict ? 2.2 : 1.8;
      ctx.stroke();

      if (!reducedMotion) {
        const tPack = (state.time * 0.38 + (isConflict ? 0.14 : 0.64)) % 1;
        const px = nd.top.x + (nd.bot.x - nd.top.x) * tPack;
        const py = nd.top.y + (nd.bot.y - nd.top.y) * tPack;
        ctx.beginPath();
        ctx.arc(px, py, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = "#F6F3EC";
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(nd.top.x, nd.top.y, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = topCol;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(nd.bot.x, nd.bot.y, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = "#B8F5D4";
      ctx.fill();

      // Clean floating typographic caption cleanly above beacon (dark espresso ground, hairline underline)
      ctx.save();
      ctx.font = `500 ${isCompact ? 10 : 11}px "Instrument Sans", sans-serif`;
      const tw = ctx.measureText(nd.item.label).width;
      const bgX = nd.top.x - tw / 2 - 5;
      const bgY = nd.top.y - 22;
      ctx.fillStyle = "rgba(26, 20, 17, 0.86)";
      ctx.fillRect(bgX, bgY, tw + 10, 16);
      ctx.fillStyle = isConflict ? "#FFB8A3" : "#B8F5D4";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(nd.item.label, nd.top.x, bgY + 8);
      ctx.restore();
    }

    // Center Precision Diamond Fulcrum (Mirrors Bisik Ledger logo)
    const fSize = 0.15;
    const diamondPts = [
      { x: 0, y: -fSize, z: 0 }, { x: fSize, y: 0, z: 0 },
      { x: 0, y: fSize, z: 0 }, { x: -fSize, y: 0, z: 0 }
    ].map((pt) => project(rotate3D(pt, rx, ry), cx, cy, scale));
    ctx.beginPath();
    ctx.moveTo(diamondPts[0].x, diamondPts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(diamondPts[i].x, diamondPts[i].y);
    ctx.closePath();
    ctx.fillStyle = isHealthy ? "#B8F5D4" : "#E05A2B";
    ctx.fill();
  }

  function loop() {
    if (state.paused) return;
    if (!state.dragging && !reducedMotion) {
      state.rotY += 0.003 + state.velY;
      state.rotX = Math.max(0.22, Math.min(0.74, state.rotX + state.velX));
      state.velY *= 0.92;
      state.velX *= 0.92;
      state.time += 0.016;
    }
    drawFrame();
    if (!reducedMotion) state.raf = requestAnimationFrame(loop);
  }

  const onDown = (e) => {
    state.dragging = true;
    const pt = e.touches ? e.touches[0] : e;
    state.lastX = pt.clientX;
    state.lastY = pt.clientY;
    canvas.style.cursor = "grabbing";
  };
  const onMove = (e) => {
    if (!state.dragging) return;
    const pt = e.touches ? e.touches[0] : e;
    const dx = pt.clientX - state.lastX;
    const dy = pt.clientY - state.lastY;
    state.lastX = pt.clientX;
    state.lastY = pt.clientY;
    state.rotY += dx * 0.008;
    state.rotX = Math.max(0.20, Math.min(0.76, state.rotX + dy * 0.006));
    state.velY = dx * 0.002;
    state.velX = dy * 0.0012;
    if (reducedMotion) drawFrame();
  };
  const onUp = () => { state.dragging = false; canvas.style.cursor = "grab"; };
  const onScroll = () => {
    state.scrollTilt = Math.min(0.14, (window.scrollY / 900) * 0.14);
    if (reducedMotion) drawFrame();
  };
  const onVis = () => {
    state.paused = document.visibilityState === "hidden";
    if (!state.paused && !reducedMotion) {
      if (state.raf) cancelAnimationFrame(state.raf);
      state.raf = requestAnimationFrame(loop);
    }
  };

  canvas.style.cursor = "grab";
  canvas.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerup", onUp, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("resize", () => drawFrame(), { passive: true });

  drawFrame();
  if (!reducedMotion) state.raf = requestAnimationFrame(loop);

  return {
    setAuditState(integrityScore, contradictions, appliedPatches) {
      state.integrityScore = integrityScore;
      const nodes = [];
      for (const c of (contradictions || []).slice(0, 4)) {
        nodes.push({ label: c.metric.split(/[\s/]/)[0], status: "conflict" });
      }
      for (const p of (appliedPatches || []).slice(0, Math.max(0, 4 - nodes.length))) {
        nodes.push({ label: `${p.metric.split(/[\s/]/)[0]} ✓`, status: "verified" });
      }
      while (nodes.length < 4) nodes.push({ label: "Aligned ✓", status: "verified" });
      state.conflicts = nodes.slice(0, 4);
      drawFrame();
    },
    destroy() {
      if (state.raf) cancelAnimationFrame(state.raf);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVis);
    }
  };
}
