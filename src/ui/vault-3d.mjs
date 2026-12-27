/**
 * Bisik Ledger: Interactive Zero-Dependency 3D Document Comparison Prism
 * Crisp light-mode architectural glass stack:
 *   Top plane    : Promotional / Draft Sheet
 *   Middle plane : L2 ML Risk Verification Lens (Cobalt)
 *   Bottom plane : Audited Filing / Ground Truth (Emerald)
 * Features 360-degree mouse & touch orbit with inertia, real-time claim-to-verified
 * beam transitions, zero-overlap left-margin leader labels, and automatic
 * visibilitychange / prefers-reduced-motion pausing.
 */

export function createFinancialVault3D(canvas) {
  if (!canvas) return { setAuditState() {}, destroy() {} };
  const ctx = canvas.getContext("2d");
  if (!ctx) return { setAuditState() {}, destroy() {} };

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  const state = {
    rotY: -0.46,
    rotX: 0.42,
    velY: 0,
    velX: 0,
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
    const w = Math.max(240, Math.round(rect.width));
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
    const fov = 5.8;
    const dist = fov / (fov + p.z * 0.56);
    return { x: cx + p.x * scale * dist, y: cy + p.y * scale * dist, z: p.z, s: dist };
  }

  function drawSheet(yLevel, rx, ry, cx, cy, scale, opts) {
    const half = 1.08;
    const corners = [
      { x: -half, y: yLevel, z: -half },
      { x: half, y: yLevel, z: -half },
      { x: half, y: yLevel, z: half },
      { x: -half, y: yLevel, z: half }
    ].map((pt) => project(rotate3D(pt, rx, ry), cx, cy, scale));

    // Soft grounding shadow beneath lowest sheet only
    if (opts.shadow) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y + 10);
      for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y + 10);
      ctx.closePath();
      ctx.fillStyle = "rgba(17, 24, 39, 0.06)";
      ctx.fill();
      ctx.restore();
    }

    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
    ctx.closePath();
    ctx.fillStyle = opts.fill;
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = opts.stroke;
    ctx.stroke();

    // Subtle ledger rule lines etched on the sheet surface
    ctx.beginPath();
    for (let g = -0.54; g <= 0.55; g += 0.54) {
      const a1 = project(rotate3D({ x: g, y: yLevel, z: -half }, rx, ry), cx, cy, scale);
      const a2 = project(rotate3D({ x: g, y: yLevel, z: half }, rx, ry), cx, cy, scale);
      ctx.moveTo(a1.x, a1.y); ctx.lineTo(a2.x, a2.y);
      const b1 = project(rotate3D({ x: -half, y: yLevel, z: g }, rx, ry), cx, cy, scale);
      const b2 = project(rotate3D({ x: half, y: yLevel, z: g }, rx, ry), cx, cy, scale);
      ctx.moveTo(b1.x, b1.y); ctx.lineTo(b2.x, b2.y);
    }
    ctx.strokeStyle = opts.grid;
    ctx.lineWidth = 0.75;
    ctx.stroke();

    // Architectural left-margin leader tag (never collides with 3D beams)
    let leftMost = corners[0];
    for (const c of corners) if (c.x < leftMost.x) leftMost = c;
    const isCompact = cx < 230;
    const tagX = isCompact ? 6 : 12;
    const tagW = isCompact ? 76 : 92;
    const tagH = 21;
    const tagY = leftMost.y;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(tagX + tagW + 2, tagY);
    ctx.lineTo(leftMost.x - 4, leftMost.y);
    ctx.strokeStyle = opts.leader;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = opts.tagBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(tagX, tagY - tagH / 2, tagW, tagH, 6);
    ctx.fill();
    ctx.stroke();

    ctx.font = `500 ${isCompact ? 9.5 : 10.5}px "Instrument Sans", sans-serif`;
    ctx.fillStyle = opts.tagTextColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(opts.label, tagX + tagW / 2, tagY + 0.5);
    ctx.restore();
  }

  function drawFrame() {
    const { w, h } = resize();
    ctx.clearRect(0, 0, w, h);

    const isNarrow = w < 380;
    const cx = w * (isNarrow ? 0.63 : 0.59);
    const cy = h * 0.53;
    const scale = Math.min(w * (isNarrow ? 0.58 : 0.72), h) * 0.30;

    const rx = Math.max(0.20, Math.min(0.76, state.rotX));
    const ry = state.rotY;
    const isHealthy = state.integrityScore >= 85;

    // 4 Fine Architectural Guide Columns
    const colPos = [
      { x: -1.08, z: -1.08 }, { x: 1.08, z: -1.08 },
      { x: 1.08, z: 1.08 }, { x: -1.08, z: 1.08 }
    ];
    ctx.strokeStyle = "rgba(17, 24, 39, 0.10)";
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    for (const cp of colPos) {
      const top = project(rotate3D({ x: cp.x, y: -0.76, z: cp.z }, rx, ry), cx, cy, scale);
      const bot = project(rotate3D({ x: cp.x, y: 0.76, z: cp.z }, rx, ry), cx, cy, scale);
      ctx.beginPath();
      ctx.moveTo(top.x, top.y);
      ctx.lineTo(bot.x, bot.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 3 Crisp Translucent Architectural Planes (Bottom -> Mid -> Top)
    drawSheet(0.76, rx, ry, cx, cy, scale, {
      fill: "rgba(240, 253, 244, 0.90)",
      stroke: "rgba(21, 128, 61, 0.42)",
      grid: "rgba(21, 128, 61, 0.10)",
      leader: "rgba(21, 128, 61, 0.45)",
      tagBorder: "rgba(21, 128, 61, 0.28)",
      tagTextColor: "#15803D",
      label: "Official filing",
      shadow: true
    });

    drawSheet(0.0, rx, ry, cx, cy, scale, {
      fill: "rgba(239, 246, 255, 0.76)",
      stroke: "rgba(29, 78, 216, 0.38)",
      grid: "rgba(29, 78, 216, 0.10)",
      leader: "rgba(29, 78, 216, 0.45)",
      tagBorder: "rgba(29, 78, 216, 0.28)",
      tagTextColor: "#1D4ED8",
      label: "L2 risk check",
      shadow: false
    });

    drawSheet(-0.76, rx, ry, cx, cy, scale, {
      fill: "rgba(255, 255, 255, 0.88)",
      stroke: "rgba(17, 24, 39, 0.22)",
      grid: "rgba(17, 24, 39, 0.06)",
      leader: "rgba(82, 82, 91, 0.40)",
      tagBorder: "rgba(17, 24, 39, 0.14)",
      tagTextColor: "#111827",
      label: "Draft claim",
      shadow: false
    });

    // 4 Data-Bound Reconciliation Pillars (depth-sorted)
    const slots = [
      { x: -0.64, z: -0.54 },
      { x: 0.64, z: -0.52 },
      { x: -0.60, z: 0.56 },
      { x: 0.62, z: 0.54 }
    ];
    const nodes = slots.map((sl, i) => {
      const item = state.conflicts[i] || { label: `Check ${i + 1}`, status: "verified" };
      const top3 = rotate3D({ x: sl.x, y: -0.76, z: sl.z }, rx, ry);
      const mid3 = rotate3D({ x: sl.x, y: 0.0, z: sl.z }, rx, ry);
      const bot3 = rotate3D({ x: sl.x, y: 0.76, z: sl.z }, rx, ry);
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
      const topCol = isConflict ? "#DC2626" : "#15803D";

      // Clean vertical alignment line from Draft -> L2 Lens -> Official Filing
      const grad = ctx.createLinearGradient(nd.top.x, nd.top.y, nd.bot.x, nd.bot.y);
      grad.addColorStop(0, topCol);
      grad.addColorStop(0.5, "#1D4ED8");
      grad.addColorStop(1, "#15803D");

      ctx.beginPath();
      ctx.moveTo(nd.top.x, nd.top.y);
      ctx.lineTo(nd.bot.x, nd.bot.y);
      ctx.strokeStyle = grad;
      ctx.lineWidth = isConflict ? 2.2 : 1.8;
      ctx.stroke();

      // Subtle traveling verification dot along beam
      if (!reducedMotion) {
        const tPack = (state.time * 0.36 + (isConflict ? 0.12 : 0.62)) % 1;
        const px = nd.top.x + (nd.bot.x - nd.top.x) * tPack;
        const py = nd.top.y + (nd.bot.y - nd.top.y) * tPack;
        ctx.beginPath();
        ctx.arc(px, py, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = "#1D4ED8";
        ctx.fill();
      }

      // Top & Bottom anchor pins
      ctx.beginPath();
      ctx.arc(nd.top.x, nd.top.y, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = topCol;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(nd.bot.x, nd.bot.y, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = "#15803D";
      ctx.fill();

      // Crisp pill label cleanly above top pin
      ctx.save();
      ctx.font = '500 10.5px "Instrument Sans", sans-serif';
      const tw = ctx.measureText(nd.item.label).width;
      const pillW = tw + 14;
      const pillH = 20;
      const pillX = nd.top.x - pillW / 2;
      const pillY = nd.top.y - 26;

      ctx.fillStyle = "#FFFFFF";
      ctx.strokeStyle = isConflict ? "rgba(220, 38, 38, 0.34)" : "rgba(21, 128, 61, 0.34)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isConflict ? "#B91C1C" : "#15803D";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(nd.item.label, nd.top.x, pillY + pillH / 2 + 0.5);
      ctx.restore();
    }

    // Center Cobalt / Emerald Verification Fulcrum Diamond (mirrors Bisik Ledger logo!)
    const fSize = 0.14;
    const diamondPts = [
      { x: 0, y: -fSize, z: 0 }, { x: fSize, y: 0, z: 0 },
      { x: 0, y: fSize, z: 0 }, { x: -fSize, y: 0, z: 0 }
    ].map((pt) => project(rotate3D(pt, rx, ry), cx, cy, scale));
    ctx.beginPath();
    ctx.moveTo(diamondPts[0].x, diamondPts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(diamondPts[i].x, diamondPts[i].y);
    ctx.closePath();
    ctx.fillStyle = isHealthy ? "#15803D" : "#1D4ED8";
    ctx.fill();
  }

  function loop() {
    if (state.paused) return;
    if (!state.dragging && !reducedMotion) {
      state.rotY += 0.0028 + state.velY;
      state.rotX = Math.max(0.22, Math.min(0.72, state.rotX + state.velX));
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
  const onUp = () => {
    state.dragging = false;
    canvas.style.cursor = "grab";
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
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("resize", () => drawFrame(), { passive: true });

  drawFrame();
  if (!reducedMotion) state.raf = requestAnimationFrame(loop);

  return {
    setAuditState(integrityScore, contradictions, appliedPatches) {
      state.integrityScore = integrityScore;
      const nodes = [];
      for (const c of (contradictions || []).slice(0, 4)) {
        const short = c.metric.split(/[\s/]/)[0];
        nodes.push({ label: short, status: "conflict" });
      }
      for (const p of (appliedPatches || []).slice(0, Math.max(0, 4 - nodes.length))) {
        const short = p.metric.split(/[\s/]/)[0];
        nodes.push({ label: `${short} ✓`, status: "verified" });
      }
      while (nodes.length < 4) nodes.push({ label: "Aligned ✓", status: "verified" });
      state.conflicts = nodes.slice(0, 4);
      drawFrame();
    },
    destroy() {
      if (state.raf) cancelAnimationFrame(state.raf);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.removeEventListener("visibilitychange", onVis);
    }
  };
}
