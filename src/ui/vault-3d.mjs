/**
 * Bisik Ledger: Interactive Zero-Dependency 3D Financial Integrity Vault
 * Real 3D perspective projection, depth-sorted translucent filing planes,
 * specular brass grid geometry, live conflict-to-verified beam morphing,
 * smooth drag/touch orbit inertia, scroll-linked elevation, and automatic
 * visibilitychange & prefers-reduced-motion energy pausing.
 */

export function createFinancialVault3D(canvas) {
  if (!canvas) return { setAuditState() {}, destroy() {} };
  const ctx = canvas.getContext("2d");
  if (!ctx) return { setAuditState() {}, destroy() {} };

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  const state = {
    rotY: -0.52,
    rotX: 0.44,
    velY: 0,
    velX: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
    scrollTilt: 0,
    time: 0,
    integrityScore: 34,
    conflicts: [
      { label: "Rev Growth", status: "conflict" },
      { label: "Op Margin", status: "conflict" },
      { label: "Leverage", status: "conflict" },
      { label: "Covenant", status: "conflict" }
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
    const fov = 5.4;
    const dist = fov / (fov + p.z * 0.62);
    return { x: cx + p.x * scale * dist, y: cy + p.y * scale * dist, z: p.z, s: dist };
  }

  function drawPlane(yLevel, rx, ry, cx, cy, scale, fillStyle, strokeStyle, gridColor, tagText) {
    const half = 1.12;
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
    ctx.fillStyle = fillStyle;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = strokeStyle;
    ctx.stroke();

    // Subtle engraved ledger grid lines on the 3D plane
    ctx.beginPath();
    for (let g = -0.56; g <= 0.57; g += 0.56) {
      const a1 = project(rotate3D({ x: g, y: yLevel, z: -half }, rx, ry), cx, cy, scale);
      const a2 = project(rotate3D({ x: g, y: yLevel, z: half }, rx, ry), cx, cy, scale);
      ctx.moveTo(a1.x, a1.y); ctx.lineTo(a2.x, a2.y);
      const b1 = project(rotate3D({ x: -half, y: yLevel, z: g }, rx, ry), cx, cy, scale);
      const b2 = project(rotate3D({ x: half, y: yLevel, z: g }, rx, ry), cx, cy, scale);
      ctx.moveTo(b1.x, b1.y); ctx.lineTo(b2.x, b2.y);
    }
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // Clean architectural leader line to left margin so plane tags NEVER collide with 3D beams
    let leftMost = corners[0];
    for (const c of corners) if (c.x < leftMost.x) leftMost = c;
    const tagX = 12;
    const tagY = leftMost.y;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(tagX + 86, tagY);
    ctx.lineTo(leftMost.x - 4, leftMost.y);
    ctx.strokeStyle = strokeStyle;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 0.9;
    ctx.setLineDash([2, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.fillStyle = "rgba(13, 35, 29, 0.88)";
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.roundRect(tagX, tagY - 10, 84, 20, 5);
    ctx.fill();
    ctx.stroke();
    ctx.font = '500 9.5px "JetBrains Mono", monospace';
    ctx.fillStyle = strokeStyle;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(tagText, tagX + 42, tagY + 0.5);
    ctx.restore();
  }

  function drawFrame() {
    const { w, h } = resize();
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.56;
    const cy = h * 0.52;
    const scale = Math.min(w * 0.78, h) * 0.305;

    const rx = Math.max(0.18, Math.min(0.82, state.rotX + state.scrollTilt));
    const ry = state.rotY;

    // Soft sovereign brass ambient halo behind the 3D vault
    const isHealthy = state.integrityScore >= 85;
    const halo = ctx.createRadialGradient(cx, cy, scale * 0.1, cx, cy, scale * 1.65);
    halo.addColorStop(0, isHealthy ? "rgba(34, 160, 107, 0.22)" : "rgba(214, 168, 79, 0.20)");
    halo.addColorStop(1, "rgba(13, 35, 29, 0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    // 4 Corner Structural Brass Columns connecting Top -> Mid -> Bottom planes
    const colPos = [
      { x: -1.12, z: -1.12 }, { x: 1.12, z: -1.12 },
      { x: 1.12, z: 1.12 }, { x: -1.12, z: 1.12 }
    ];
    ctx.strokeStyle = "rgba(214, 168, 79, 0.22)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    for (const cp of colPos) {
      const top = project(rotate3D({ x: cp.x, y: -0.78, z: cp.z }, rx, ry), cx, cy, scale);
      const bot = project(rotate3D({ x: cp.x, y: 0.78, z: cp.z }, rx, ry), cx, cy, scale);
      ctx.beginPath();
      ctx.moveTo(top.x, top.y);
      ctx.lineTo(bot.x, bot.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 3 Translucent Financial Disclosure Planes (sorted bottom-to-top for clean painter's order)
    drawPlane(0.78, rx, ry, cx, cy, scale, "rgba(21, 115, 71, 0.16)", "rgba(74, 222, 128, 0.72)", "rgba(74, 222, 128, 0.14)", "AUDITED 10-K");
    drawPlane(0.0, rx, ry, cx, cy, scale, "rgba(214, 168, 79, 0.10)", "rgba(214, 168, 79, 0.75)", "rgba(214, 168, 79, 0.13)", "L2 ML RISK");
    drawPlane(-0.78, rx, ry, cx, cy, scale, "rgba(246, 243, 236, 0.08)", "rgba(246, 243, 236, 0.62)", "rgba(246, 243, 236, 0.10)", "DECK / CLAIM");

    // Interactive Data-Bound Reconciliation Pillars (wider perimeter spacing for zero overlap)
    const slots = [
      { x: -0.68, z: -0.56 },
      { x: 0.68, z: -0.54 },
      { x: -0.64, z: 0.60 },
      { x: 0.66, z: 0.56 }
    ];
    const nodes = slots.map((sl, i) => {
      const item = state.conflicts[i] || { label: `Check ${i + 1}`, status: "verified" };
      const top3 = rotate3D({ x: sl.x, y: -0.78, z: sl.z }, rx, ry);
      const mid3 = rotate3D({ x: sl.x, y: 0.0, z: sl.z }, rx, ry);
      const bot3 = rotate3D({ x: sl.x, y: 0.78, z: sl.z }, rx, ry);
      return {
        item,
        depth: mid3.z,
        top: project(top3, cx, cy, scale),
        mid: project(mid3, cx, cy, scale),
        bot: project(bot3, cx, cy, scale)
      };
    });
    nodes.sort((a, b) => b.depth - a.depth);

    const pulse = 0.5 + 0.5 * Math.sin(state.time * 2.4);
    for (const nd of nodes) {
      const isConflict = nd.item.status === "conflict";
      const colorBeam = isConflict ? "rgba(232, 93, 74, 0.85)" : "rgba(52, 211, 153, 0.85)";
      const colorGlow = isConflict ? `rgba(232, 93, 74, ${(0.22 + 0.16 * pulse).toFixed(2)})` : "rgba(52, 211, 153, 0.22)";

      // Vertical reconciliation beam from Deck -> ML Matrix -> Audited Ground Truth
      const grad = ctx.createLinearGradient(nd.top.x, nd.top.y, nd.bot.x, nd.bot.y);
      grad.addColorStop(0, isConflict ? "#f87171" : "#34d399");
      grad.addColorStop(0.5, "#d6a84f");
      grad.addColorStop(1, "#34d399");

      ctx.beginPath();
      ctx.moveTo(nd.top.x, nd.top.y);
      ctx.lineTo(nd.bot.x, nd.bot.y);
      ctx.strokeStyle = grad;
      ctx.lineWidth = isConflict ? 2.4 : 2.0;
      ctx.stroke();

      // Animated pulse packet traveling along the 3D beam
      if (!reducedMotion) {
        const tPack = (state.time * 0.42 + (isConflict ? 0.1 : 0.6)) % 1;
        const px = nd.top.x + (nd.bot.x - nd.top.x) * tPack;
        const py = nd.top.y + (nd.bot.y - nd.top.y) * tPack;
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = "#fcfbf7";
        ctx.fill();
      }

      // Top Beacon & Bottom Ground Truth Anchor
      ctx.beginPath();
      ctx.arc(nd.top.x, nd.top.y, isConflict ? 7.5 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = colorGlow;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(nd.top.x, nd.top.y, 4.0, 0, Math.PI * 2);
      ctx.fillStyle = colorBeam;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(nd.bot.x, nd.bot.y, 4.0, 0, Math.PI * 2);
      ctx.fillStyle = "#34d399";
      ctx.fill();

      // Clean floating pill label above top beacon (never overlaps beams)
      ctx.save();
      ctx.font = '500 10px "Instrument Sans", sans-serif';
      const tw = ctx.measureText(nd.item.label).width;
      const pillW = tw + 12;
      const pillH = 18;
      const pillX = nd.top.x - pillW / 2;
      const pillY = nd.top.y - 24;
      ctx.fillStyle = "rgba(10, 27, 22, 0.88)";
      ctx.strokeStyle = isConflict ? "rgba(248, 113, 113, 0.45)" : "rgba(52, 211, 153, 0.45)";
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isConflict ? "#fecaca" : "#a7f3d0";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(nd.item.label, nd.top.x, pillY + pillH / 2 + 0.5);
      ctx.restore();
    }

    // Center Floating Diamond Fulcrum (mirrors the Bisik Ledger Logo!)
    const fSize = 0.15;
    const diamondPts = [
      { x: 0, y: -fSize, z: 0 }, { x: fSize, y: 0, z: 0 },
      { x: 0, y: fSize, z: 0 }, { x: -fSize, y: 0, z: 0 }
    ].map((pt) => project(rotate3D(pt, rx, ry), cx, cy, scale));
    ctx.beginPath();
    ctx.moveTo(diamondPts[0].x, diamondPts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(diamondPts[i].x, diamondPts[i].y);
    ctx.closePath();
    ctx.fillStyle = isHealthy ? "#22a06b" : "#d6a84f";
    ctx.fill();
  }

  function loop() {
    if (state.paused) return;
    if (!state.dragging && !reducedMotion) {
      state.rotY += 0.0038 + state.velY;
      state.rotX = Math.max(0.22, Math.min(0.76, state.rotX + state.velX));
      state.velY *= 0.92;
      state.velX *= 0.92;
      state.time += 0.016;
    }
    drawFrame();
    if (!reducedMotion) {
      state.raf = requestAnimationFrame(loop);
    }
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
    state.rotY += dx * 0.0085;
    state.rotX = Math.max(0.2, Math.min(0.78, state.rotX + dy * 0.0065));
    state.velY = dx * 0.0022;
    state.velX = dy * 0.0014;
    if (reducedMotion) drawFrame();
  };
  const onUp = () => {
    state.dragging = false;
    canvas.style.cursor = "grab";
  };
  const onScroll = () => {
    state.scrollTilt = Math.min(0.16, (window.scrollY / 900) * 0.16);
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
        nodes.push({ label: c.metric.split(" ")[0], status: "conflict" });
      }
      for (const p of (appliedPatches || []).slice(0, Math.max(0, 4 - nodes.length))) {
        nodes.push({ label: `${p.metric.split(" ")[0]} ✓`, status: "verified" });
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
