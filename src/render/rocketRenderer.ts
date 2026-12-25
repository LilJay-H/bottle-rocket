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
}

/**
 * Whitebox geometric vector rocket renderer.
 * Draws the rocket centered at its physical midpoint along +X (nose at +L/2, nozzle at -L/2).
 * Ready for M2 art pass to upgrade shapes/textures without changing call signatures.
 */
export class RocketRenderer {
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
    } = opts;

    const { bottle, nose, fins, nozzle, avionics } = resolved;
    const L = bottle.lengthM * scalePxPerM;
    const D = bottle.diameterM * scalePxPerM;
    const R = D * 0.5;

    // Slight bulge/jitter when overpressurized on launchpad
    const bulge = inRedZone ? 1 + overRatio * 0.08 + Math.sin(animTime * 42) * 0.02 : 1;
    const rEff = R * bulge;

    // Local coordinates: s = 0 at -L/2 (nozzle), s = 1 at +L/2 (nose tip)
    const sToX = (s: number) => (s - 0.5) * L;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.8, Math.min(3, scalePxPerM * 0.012));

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

    // 2. Fins (if equipped)
    if (fins.id !== 'fins_none') {
      const finX = sToX(bottle.anchors.fin);
      const isGlider = fins.id === 'fins_balsa_glider';
      const finSpan = (isGlider ? D * 1.45 : D * 0.85) * (finBroken ? 0.28 : 1);
      const finChord = L * (isGlider ? 0.28 : 0.22);

      const wet = fins.id === 'fins_cardboard' ? opts.wetness ?? 0 : 0;
      const finColors: Record<string, string> = {
        fins_cardboard: `hsl(32 64% ${58-30*wet}%)`,
        fins_plastic: '#60A5FA',
        fins_balsa_glider: '#E9C46A',
      };
      ctx.fillStyle = finColors[fins.id] ?? '#CBD5E1';

      // Top & bottom fins
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(finX + finChord * 0.5, side * rEff * 0.85);
        ctx.lineTo(finX - finChord * 0.4, wet * finSpan * .5 + side * (rEff + finSpan));
        ctx.lineTo(finX - finChord * 0.65, wet * finSpan * .5 + side * (rEff + finSpan * 0.85));
        ctx.lineTo(finX - finChord * 0.45, side * rEff * 0.85);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 3. Nozzle
    const nozX = sToX(bottle.anchors.nozzle);
    const nozW = L * 0.08;
    const nozR = Math.max(3, (nozzle.diameterMm / 12) * rEff * 0.48);
    const nozzleColors: Record<string, string> = {
      nozzle_tape: '#64748B',
      nozzle_rubber: '#334155',
      nozzle_narrow: '#0F766E',
      nozzle_valve: '#EAB308',
    };
    ctx.fillStyle = nozzleColors[nozzle.id] ?? '#475569';
    ctx.beginPath();
    ctx.moveTo(nozX + nozW * 0.5, -nozR * 0.85);
    ctx.lineTo(nozX - nozW, -nozR * 1.15);
    ctx.lineTo(nozX - nozW, nozR * 1.15);
    ctx.lineTo(nozX + nozW * 0.5, nozR * 0.85);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 4. Bottle Body
    const bodyStart = sToX(0.06);
    const bodyEnd = sToX(0.9);
    const bodyLen = bodyEnd - bodyStart;

    const bottleFill: Record<string, string> = {
      bottle_mineral: '#E0F2FE',
      bottle_cola: '#DCFCE7',
      bottle_double: '#FEF3C7',
      bottle_soda: '#E2E8F0',
    };
    ctx.fillStyle = inRedZone ? '#FEE2E2' : bottleFill[bottle.id] ?? '#E0F2FE';

    if (isSplit) {
      // Split gap in the middle for visual comedy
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
      ctx.beginPath();
      ctx.roundRect(bodyStart, -rEff, bodyLen, rEff * 2, rEff * 0.35);
      ctx.fill();

      // Water fill inside bottle
      if (waterRatio > 0.005) {
        ctx.save();
        ctx.clip();
        const [wMin, wMax] = bottle.waterRange;
        const fillEndS = wMin + (wMax - wMin) * Math.min(1, waterRatio);
        const waterEndX = sToX(fillEndS);
        ctx.fillStyle = {
          prop_water:'#38bdf8bb', prop_brine:'#dbeaf3', prop_syrup:'#d97706',
          prop_soap:'#2dd4bf', prop_cola_mentos:'#643528'
        }[opts.fluid ?? 'prop_water'];
        ctx.fillRect(bodyStart, -rEff * 1.2, Math.max(0, waterEndX - bodyStart), rEff * 2.4);
        if (opts.fluid === 'prop_soap') {
          ctx.strokeStyle = 'white';
          for (let i=-2;i<=2;i++) {
            ctx.beginPath();
            ctx.arc(waterEndX,i*rEff*.35,rEff*.18,0,Math.PI*2);
            ctx.stroke();
          }
        }
        ctx.restore();
        if (opts.fluid === 'prop_cola_mentos') {
          ctx.fillStyle = 'white';
          ctx.beginPath();
          ctx.arc(waterEndX,-rEff*1.65,4,0,Math.PI*2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // Re-stroke outline
      ctx.beginPath();
      ctx.roundRect(bodyStart, -rEff, bodyLen, rEff * 2, rEff * 0.35);
      ctx.stroke();

      // Double bottle tape seam
      if (bottle.canSplit) {
        const seamX = (bodyStart + bodyEnd) * 0.5;
        ctx.fillStyle = inRedZone ? '#EF4444' : '#94A3B8';
        ctx.fillRect(seamX - L * 0.04, -rEff * 1.04, L * 0.08, rEff * 2.08);
        ctx.strokeRect(seamX - L * 0.04, -rEff * 1.04, L * 0.08, rEff * 2.08);
      }
    }

    // 5. Avionics Pod
    if (avionics.id !== 'avionics_none') {
      const avX = sToX(bottle.anchors.avionics);
      const podW = L * 0.14;
      const podH = rEff * 0.9;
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

    // 6. Nose Cone
    if (nose.id !== 'nose_none') {
      const noseBaseX = sToX(0.88);
      const noseLen = noseCrumpled ? L * 0.1 : L * 0.28;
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
