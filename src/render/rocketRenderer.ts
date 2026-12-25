import type { ResolvedLoadout, SimSnapshot } from '../types/contracts';

const INK = '#1E293B';

export interface RocketDrawOptions {
  resolved: ResolvedLoadout;
  fluid?: import('../types/contracts').PropellantId;
  wetness?: number;
  waterRatio: number;
  finBroken: boolean;
  isSplit: boolean;
  stageDeployed: boolean;
  pitchInput: -1 | 0 | 1;
  inRedZone: boolean;
  overRatio: number;
  noseCrumpled: boolean;
  scalePxPerM: number;
  animTime: number;
  showPadGuides?: boolean;
}

/**
 * Hand-crafted PET bottle rocket vector renderer.
 * Draws the rocket centered at its physical midpoint along +X (nose at +L/2, nozzle at -L/2).
 * Follows the 2.5m Cola-bottle visual proportions: D = 0.30 L, 3-fin span W = 0.56 L.
 */
export class RocketRenderer {
  private traceBottleProfile(
    ctx: CanvasRenderingContext2D,
    sToX: (s: number) => number,
    rEff: number
  ): void {
    const rNeck = rEff * 0.36;
    ctx.beginPath();
    // 92% -> 76% (s: 0.08 -> 0.24): S-curve shoulder from neck (0.36D) to full cylinder (D)
    ctx.moveTo(sToX(0.08), -rNeck);
    ctx.bezierCurveTo(sToX(0.14), -rNeck, sToX(0.17), -rEff, sToX(0.24), -rEff);
    // 76% -> 18% (s: 0.24 -> 0.82): straight PET body cylinder
    ctx.lineTo(sToX(0.82), -rEff);
    // 18% -> 0% (s: 0.82 -> 1.00): rounded dome / bottle base (radius ~0.38 D)
    ctx.bezierCurveTo(sToX(0.94), -rEff, sToX(1.0), -rEff * 0.62, sToX(1.0), 0);
    ctx.bezierCurveTo(sToX(1.0), rEff * 0.62, sToX(0.94), rEff, sToX(0.82), rEff);
    // 18% -> 76% bottom edge
    ctx.lineTo(sToX(0.24), rEff);
    // 76% -> 92% bottom S-curve shoulder back to neck
    ctx.bezierCurveTo(sToX(0.17), rEff, sToX(0.14), rNeck, sToX(0.08), rNeck);
    ctx.closePath();
  }

  drawRocketLocal(ctx: CanvasRenderingContext2D, opts: RocketDrawOptions): void {
    const {
      resolved,
      waterRatio,
      finBroken,
      isSplit,
      stageDeployed,
      pitchInput,
      inRedZone,
      overRatio,
      noseCrumpled,
      scalePxPerM,
      animTime,
      showPadGuides = false,
    } = opts;

    const { bottle, nose, fins, nozzle, avionics } = resolved;
    const L = bottle.lengthM * scalePxPerM;
    // Proportions: D = 0.30 L (double bottle slightly slimmer 0.24 L so its length reads cleanly)
    const D = bottle.id === 'bottle_double' ? L * 0.24 : L * 0.3;
    const R = D * 0.5;

    // Slight bulge/jitter when overpressurized on launchpad
    const bulge = inRedZone ? 1 + overRatio * 0.08 + Math.sin(animTime * 42) * 0.02 : 1;
    const rEff = R * bulge;

    // Local coordinates: s = 0 at -L/2 (nozzle tip, 100%), s = 1 at +L/2 (nose top, 0%)
    const sToX = (s: number) => (s - 0.5) * L;
    const inkW = Math.max(1.5, Math.min(2.5, L * 0.024));

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = INK;
    ctx.lineWidth = inkW;

    // 1. Deployed Stage 2 Glider Wings (behind body)
    if (stageDeployed && !finBroken) {
      const wingX = sToX(0.38);
      const span = D * 2.1;
      const chord = L * 0.24;
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.moveTo(wingX + chord * 0.45, -rEff * 0.5);
      ctx.lineTo(wingX - chord * 0.25, -span);
      ctx.lineTo(wingX - chord * 0.65, -span * 0.92);
      ctx.lineTo(wingX - chord * 0.45, -rEff * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(wingX + chord * 0.45, rEff * 0.5);
      ctx.lineTo(wingX - chord * 0.25, span);
      ctx.lineTo(wingX - chord * 0.65, span * 0.92);
      ctx.lineTo(wingX - chord * 0.45, rEff * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // 2. Fins (68%~94% -> s = 0.06..0.32; 3-fin total span W = 0.56 L => side extend = 0.13 L)
    if (fins.id !== 'fins_none') {
      const isGlider = fins.id === 'fins_balsa_glider';
      const finSpan = (isGlider ? L * 0.2 : L * 0.13) * (finBroken ? 0.28 : 1);
      const rootFrontX = sToX(0.32);
      const rootBackX = sToX(0.06);
      const tipFrontX = sToX(0.18);
      const tipBackX = sToX(0.05);

      const wet = fins.id === 'fins_cardboard' ? opts.wetness ?? 0 : 0;
      const finColors: Record<string, string> = {
        fins_cardboard: wet > 0.05 ? `hsl(40 36% ${92 - 36 * wet}%)` : '#F7F4EC',
        fins_plastic: '#E2E8F0',
        fins_balsa_glider: '#E9C46A',
      };
      ctx.fillStyle = finColors[fins.id] ?? '#F7F4EC';

      // Top & bottom trapezoidal side fins
      ctx.lineWidth = 1.5;
      for (const side of [-1, 1]) {
        const yRoot = side * rEff * 0.88;
        const yTip = wet * finSpan * 0.4 + side * (rEff + finSpan);
        ctx.beginPath();
        ctx.moveTo(rootFrontX, yRoot);
        ctx.lineTo(tipFrontX, yTip);
        ctx.lineTo(tipBackX, yTip * 0.96);
        ctx.lineTo(rootBackX, side * rEff * 0.45);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Root tape strip (#FACC15, 2~3px)
        ctx.fillStyle = '#FACC15';
        const tapeH = Math.max(2, Math.min(3, L * 0.032));
        ctx.fillRect(
          sToX(0.1),
          side < 0 ? yRoot - tapeH : yRoot,
          sToX(0.3) - sToX(0.1),
          tapeH
        );
        ctx.fillStyle = finColors[fins.id] ?? '#F7F4EC';
      }
      ctx.lineWidth = inkW;
    }

    // 3. Nozzle & Security Ring (92%~100% -> s = 0.00..0.08, width 0.40 D)
    const nozHalfW = D * 0.2;
    const nozzleColors: Record<string, string> = {
      nozzle_tape: '#334155',
      nozzle_rubber: '#334155',
      nozzle_narrow: '#0F766E',
      nozzle_valve: '#475569',
    };
    // Nozzle core (#334155)
    ctx.fillStyle = nozzleColors[nozzle.id] ?? '#334155';
    ctx.beginPath();
    ctx.roundRect(sToX(0.0), -nozHalfW, sToX(0.08) - sToX(0.0), nozHalfW * 2, 1.5);
    ctx.fill();
    ctx.stroke();

    // Tamper-evident security ring (#DC2626) at neck base (s = 0.055..0.09)
    ctx.fillStyle = '#DC2626';
    const ringHalfW = D * 0.22;
    ctx.beginPath();
    ctx.roundRect(sToX(0.055), -ringHalfW, sToX(0.095) - sToX(0.055), ringHalfW * 2, 1);
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.lineWidth = inkW;

    // 4. Transparent PET Bottle Body (0%~92% -> s = 0.08..1.00)
    const bottleFill: Record<string, string> = {
      bottle_mineral: 'rgba(224, 242, 254, 0.88)',
      bottle_cola: 'rgba(241, 245, 249, 0.90)',
      bottle_double: 'rgba(254, 243, 199, 0.90)',
      bottle_soda: 'rgba(226, 232, 240, 0.92)',
    };
    ctx.fillStyle = inRedZone ? 'rgba(254, 226, 226, 0.92)' : bottleFill[bottle.id] ?? 'rgba(224, 242, 254, 0.88)';

    if (isSplit) {
      const bodyStart = sToX(0.08);
      const bodyEnd = sToX(0.96);
      const bodyLen = bodyEnd - bodyStart;
      const mid = (bodyStart + bodyEnd) * 0.5;
      ctx.beginPath();
      ctx.roundRect(bodyStart, -rEff, bodyLen * 0.42, rEff * 2, rEff * 0.3);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.roundRect(mid + bodyLen * 0.08, -rEff, bodyLen * 0.42, rEff * 2, rEff * 0.3);
      ctx.fill();
      ctx.stroke();
    } else {
      this.traceBottleProfile(ctx, sToX, rEff);
      ctx.fill();

      // Clipped interior details (water, meniscus, lower blue shadow, waist band, specular highlight, wall ticks)
      ctx.save();
      this.traceBottleProfile(ctx, sToX, rEff);
      ctx.clip();

      // Water fill inside bottle
      const [wMin, wMax] = bottle.waterRange;
      if (waterRatio > 0.005) {
        const fillEndS = wMin + (wMax - wMin) * Math.min(1, waterRatio);
        const waterStartX = sToX(0.08);
        const waterEndX = sToX(fillEndS);
        const waterW = Math.max(0, waterEndX - waterStartX);

        const fluidColors: Record<string, string> = {
          prop_water: 'rgba(56, 189, 248, 0.85)',
          prop_brine: 'rgba(219, 234, 243, 0.9)',
          prop_syrup: 'rgba(217, 119, 6, 0.85)',
          prop_soap: 'rgba(45, 212, 191, 0.85)',
          prop_cola_mentos: 'rgba(100, 53, 40, 0.88)',
        };
        ctx.fillStyle = fluidColors[opts.fluid ?? 'prop_water'] ?? 'rgba(56, 189, 248, 0.85)';
        ctx.fillRect(waterStartX, -rEff * 1.2, waterW, rEff * 2.4);

        // Lower/underside subtle deep-blue depth shadow rgba(2,132,199,0.25)
        if ((opts.fluid ?? 'prop_water') === 'prop_water') {
          ctx.fillStyle = 'rgba(2, 132, 199, 0.25)';
          ctx.fillRect(waterStartX, rEff * 0.15, waterW, rEff * 1.05);
          ctx.fillRect(waterStartX, -rEff * 1.2, Math.min(waterW, L * 0.14), rEff * 2.4);
        }

        // Meniscus top-edge highlight (2px #E0F2FE)
        ctx.strokeStyle = '#E0F2FE';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(waterEndX, -rEff * 0.98);
        ctx.quadraticCurveTo(waterEndX - Math.min(3, L * 0.03), 0, waterEndX, rEff * 0.98);
        ctx.stroke();

        if (opts.fluid === 'prop_soap') {
          ctx.strokeStyle = 'white';
          ctx.lineWidth = 1.2;
          for (let i = -2; i <= 2; i++) {
            ctx.beginPath();
            ctx.arc(waterEndX, i * rEff * 0.35, rEff * 0.18, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // 42%~56% translucent vermilion waist band rgba(220,38,38,0.22), height 0.10 L
      ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
      ctx.fillRect(sToX(0.46), -rEff * 1.05, L * 0.1, rEff * 2.1);

      // Left/upper 1/4 white specular highlight strip (#FFFFFF 45%, width 0.08 D)
      const hiW = Math.max(1.5, D * 0.08);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fillRect(sToX(0.24), -rEff * 0.72, sToX(0.84) - sToX(0.24), hiW);

      // Bottle wall graduated ticks (50% opaque ink along lower wall)
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
      ctx.lineWidth = 1;
      for (const pct of [0.2, 0.4, 0.6, 0.8]) {
        const tx = sToX(wMin + (wMax - wMin) * pct);
        const tickLen = pct === 0.4 ? rEff * 0.46 : rEff * 0.32;
        ctx.beginPath();
        ctx.moveTo(tx, rEff * 0.96);
        ctx.lineTo(tx, rEff * 0.96 - tickLen);
        ctx.stroke();
      }

      // 14%~18% (s = 0.82..0.86) #FACC15 thin tape ring (height 0.04 L, 1px #1E293B stroke)
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(sToX(0.82), -rEff * 1.04, L * 0.04, rEff * 2.08);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.strokeRect(sToX(0.82), -rEff * 1.04, L * 0.04, rEff * 2.08);

      ctx.restore();

      if (opts.fluid === 'prop_cola_mentos' && waterRatio > 0.005) {
        const fillEndS = wMin + (wMax - wMin) * Math.min(1, waterRatio);
        ctx.fillStyle = 'white';
        ctx.beginPath();
        ctx.arc(sToX(fillEndS), -rEff * 1.65, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Re-stroke PET outer ink outline (#1E293B)
      ctx.strokeStyle = INK;
      ctx.lineWidth = inkW;
      this.traceBottleProfile(ctx, sToX, rEff);
      ctx.stroke();

      // Double bottle center tape seam
      if (bottle.canSplit) {
        const seamX = sToX(0.5);
        ctx.fillStyle = inRedZone ? '#EF4444' : '#94A3B8';
        ctx.fillRect(seamX - L * 0.035, -rEff * 1.04, L * 0.07, rEff * 2.08);
        ctx.lineWidth = 1.2;
        ctx.strokeRect(seamX - L * 0.035, -rEff * 1.04, L * 0.07, rEff * 2.08);
        ctx.lineWidth = inkW;
      }

      // Recommended fill zone bracket (25%~45%) outside bottle in mint green #6EE7B7 on launchpad
      if (showPadGuides) {
        const recStart = sToX(wMin + (wMax - wMin) * 0.25);
        const recEnd = sToX(wMin + (wMax - wMin) * 0.45);
        const by = -rEff - 4.5;
        ctx.save();
        ctx.strokeStyle = '#6EE7B7';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(recStart, by + 3);
        ctx.lineTo(recStart, by);
        ctx.lineTo(recEnd, by);
        ctx.lineTo(recEnd, by + 3);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Center fin ridge hint (for 3-fin look)
    if (fins.id !== 'fins_none') {
      ctx.save();
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sToX(0.08), 0);
      ctx.lineTo(sToX(0.28), 0);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Avionics Pod
    if (avionics.id !== 'avionics_none') {
      const avX = sToX(bottle.anchors.avionics);
      const podW = L * 0.14;
      const podH = rEff * 0.85;
      ctx.fillStyle = avionics.hasStage2 ? '#8B5CF6' : '#10B981';
      ctx.beginPath();
      ctx.roundRect(avX - podW * 0.5, -podH * 0.5, podW, podH, 3);
      ctx.fill();
      ctx.stroke();

      // Servo deflection tab indicator
      if (pitchInput !== 0) {
        ctx.strokeStyle = '#F97316';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(avX, 0);
        ctx.lineTo(avX - podW * 0.6, -pitchInput * rEff * 0.9);
        ctx.stroke();
        ctx.strokeStyle = INK;
      }
    }

    // 6. Nose Cone (mounts cleanly over dome when equipped)
    if (nose.id !== 'nose_none') {
      const noseBaseX = sToX(0.84);
      const noseLen = noseCrumpled ? L * 0.12 : L * 0.24;
      const noseColors: Record<string, string> = {
        nose_cardboard: '#E9B97A',
        nose_foam: '#F8FAFC',
        nose_fairing: '#F97316',
      };
      ctx.fillStyle = noseColors[nose.id] ?? '#F97316';
      ctx.beginPath();
      ctx.moveTo(noseBaseX, -rEff);
      ctx.quadraticCurveTo(noseBaseX + noseLen * 0.65, -rEff * 0.6, noseBaseX + noseLen, 0);
      ctx.quadraticCurveTo(noseBaseX + noseLen * 0.65, rEff * 0.6, noseBaseX, rEff);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Draw large Workshop blueprint preview with CoM (yellow bullseye), CoP (blue feather),
   * hover ghost markers, and unstable red wobble animation.
   */
  drawWorkshopPreview(
    ctx: CanvasRenderingContext2D,
    snapshot: SimSnapshot,
    width: number,
    height: number,
    animTime: number
  ): { comPx: { x: number; y: number }; copPx: { x: number; y: number } } {
    ctx.clearRect(0, 0, width, height);

    // Lab notebook grid background
    ctx.fillStyle = '#FBF9F4';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.08)';
    ctx.lineWidth = 1;
    const grid = 24;
    for (let x = 0; x < width; x += grid) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += grid) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const { resolvedLoadout, evaluation, hoverEvaluation } = snapshot;
    const scalePxPerM = Math.min(width * 0.56 / resolvedLoadout.bottle.lengthM, 720);
    const centerX = width * 0.5;
    const centerY = height * 0.52;

    // Unstable red-light wobble
    const wobbleRad =
      evaluation.stability === 'red'
        ? Math.sin(animTime * 6.5) * 0.16
        : evaluation.stability === 'yellow'
          ? Math.sin(animTime * 3.5) * 0.04
          : 0;

    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(wobbleRad);

    // Airflow direction indicator (left-to-right nose points right, wind hits from right)
    this.drawRocketLocal(ctx, {
      resolved: resolvedLoadout,
      waterRatio: 0,
      finBroken: false,
      isSplit: false,
      stageDeployed: false,
      pitchInput: 0,
      inRedZone: false,
      overRatio: 0,
      noseCrumpled: false,
      scalePxPerM,
      animTime,
    });

    const L = resolvedLoadout.bottle.lengthM * scalePxPerM;
    const sToX = (s: number) => (s - 0.5) * L;

    // Hover preview ghost markers
    if (hoverEvaluation) {
      const ghostComX = sToX(hoverEvaluation.sCoM);
      const ghostCopX = sToX(hoverEvaluation.sCoP);
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ghostComX, 0, 11, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#0284C7';
      ctx.beginPath();
      ctx.arc(ghostCopX, 0, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Current CoM marker (yellow bullseye + short plumb)
    const comLocalX = sToX(evaluation.sCoM);
    const copLocalX = sToX(evaluation.sCoP);

    // CoP marker (blue wind vane feather)
    ctx.fillStyle = '#0EA5E9';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(copLocalX + 12, 0);
    ctx.lineTo(copLocalX - 8, -10);
    ctx.lineTo(copLocalX - 3, 0);
    ctx.lineTo(copLocalX - 8, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // CoM marker (black/yellow target circle)
    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.arc(comLocalX, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(comLocalX, 0, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Unstable curved red flip warning arrow
    if (evaluation.stability === 'red') {
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(comLocalX, 0, 38, -Math.PI * 0.85, -Math.PI * 0.25);
      ctx.stroke();
    }

    ctx.restore();

    // Compute screen positions for DOM data-testid markers
    const cosW = Math.cos(wobbleRad);
    const sinW = Math.sin(wobbleRad);
    const comPx = {
      x: centerX + comLocalX * cosW,
      y: centerY + comLocalX * sinW,
    };
    const copPx = {
      x: centerX + copLocalX * cosW,
      y: centerY + copLocalX * sinW,
    };

    return { comPx, copPx };
  }
}
