import { MILESTONES, PHYSICS_CONSTANTS } from '../catalog';
import type { MilestoneDef, SimSnapshot } from '../types/contracts';
import type { Camera2D } from './camera2d';

const INK = '#1E293B';

/**
 * Whitebox 2D world renderer: 3-layer altitude sky, ground & ruler ticks,
 * 6 landmark silhouettes, backstop hay bale, windsock, best-record flag,
 * and ghost/current trajectory lines.
 */
export class WorldRenderer {
  drawWorld(
    ctx: CanvasRenderingContext2D,
    camera: Camera2D,
    snapshot: SimSnapshot,
    width: number,
    height: number,
    animTime: number
  ): void {
    const bounds = camera.getVisibleBounds();

    // 1. Sky three-band gradient based on altitude
    this.drawSky(ctx, camera, snapshot, width, height, animTime);

    const w = snapshot.weather;
    if (w) {
      ctx.save();
      for (const t of w.thermals) {
        const top = camera.worldToScreen(t.xCenterM,t.yCapM);
        const half = camera.worldToScreen(t.xCenterM+t.sigmaM,0).x-top.x;
        const glow = ctx.createLinearGradient(top.x-half,0,top.x+half,0);
        glow.addColorStop(0,'#fbbf2400');
        glow.addColorStop(.5,'#fbbf2440');
        glow.addColorStop(1,'#fbbf2400');
        ctx.fillStyle = glow;
        ctx.fillRect(top.x-half,top.y,2*half,height-top.y);
        ctx.fillStyle = '#b45309';
        ctx.fillRect(top.x-half,top.y,2*half,2);
        ctx.fillText('↑ '+Math.round(t.yCapM)+' m',top.x,top.y-5);
      }
      ctx.strokeStyle = '#25638e55';
      ctx.beginPath();
      for (let i=0;i<24;i++) {
        const v = i<12 ? w.windUpperMs : w.windGroundMs;
        const y = height*(.12+i*.027);
        const x = ((i*191+animTime*v*30)%width+width)%width;
        ctx.moveTo(x,y);
        ctx.lineTo(x+12*v,y);
      }
      if (w.kind==='drizzle') for(let i=0;i<140;i++) {
        const x = i*239%width, y = (i*97+animTime*310)%height;
        ctx.moveTo(x,y);
        ctx.lineTo(x-3,y+11);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 2. Ground plane & soil
    const groundY = camera.worldToScreen(0, 0).y;
    if (groundY < height + 40) {
      // Soil layer
      ctx.fillStyle = '#D4A373';
      ctx.fillRect(0, groundY, width, height - groundY + 40);

      // Grass top strip
      const grassH = Math.max(8, Math.min(20, camera.pixelsPerMeter * 0.45));
      ctx.fillStyle = '#52B788';
      ctx.fillRect(0, groundY, width, grassH);

      // Bold ground ink line
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, groundY);
      ctx.lineTo(width, groundY);
      ctx.stroke();
    }

    // 3. Backstop hay bale at x = -15m
    this.drawBackstop(ctx, camera);

    // 4. Landmarks (6 milestones)
    const reachedSet = new Set(snapshot.economy.reachedMilestones);
    for (const ms of MILESTONES) {
      if (ms.distance >= bounds.minX - 60 && ms.distance <= bounds.maxX + 60) {
        this.drawMilestone(ctx, camera, ms, reachedSet.has(ms.id));
      }
    }

    // 5. Distance ruler posts (10m / 50m adaptive)
    this.drawRulerTicks(ctx, camera, bounds.minX, bounds.maxX);

    // 6. Launchpad stand + windsock
    this.drawLaunchpadAndWindsock(ctx, camera, snapshot, animTime);

    // 7. Best record flag
    if (snapshot.economy.bestDistance > 0.5) {
      this.drawRecordFlag(ctx, camera, snapshot.economy.bestDistance, snapshot.windSpeed, animTime);
    }

    const pin = snapshot.pinnedExperiment?.trail;
    if (pin?.length) {
      this.drawTrail(ctx,camera,pin,'#0891b2',[10,4,2,4],2);
      const pt = pin[pin.length-1];
      const end = camera.worldToScreen(pt.x,pt.y);
      ctx.save();
      ctx.fillStyle = '#0369a1';
      ctx.fillRect(end.x,end.y-32,2,32);
      ctx.fillRect(end.x,end.y-32,40,17);
      ctx.fillStyle = 'white';
      ctx.fillText('📌 Pin',end.x+2,end.y-20);
      ctx.restore();
    }
    // 8. Previous run ghost trajectory
    if (snapshot.ghostTrail.length >= 2) {
      this.drawTrail(ctx, camera, snapshot.ghostTrail, 'rgba(30, 41, 59, 0.25)', [6, 6], 2);
    }

    // 9. Current run trajectory
    if (snapshot.phase !== 'launchpad' && snapshot.currentTrail.length >= 2) {
      this.drawTrail(ctx, camera, snapshot.currentTrail, 'rgba(249, 115, 22, 0.72)', [], 2.5);
    }

    // 10. Launchpad drag-to-aim angle arc
    if (snapshot.phase === 'launchpad') {
      this.drawAimGuide(ctx, camera, snapshot);
    }
  }

  private drawSky(
    ctx: CanvasRenderingContext2D,
    camera: Camera2D,
    snapshot: SimSnapshot,
    width: number,
    height: number,
    animTime: number
  ): void {
    const alt = Math.max(0, camera.y);
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    if (alt > 120) {
      grad.addColorStop(0, '#0F172A');
      grad.addColorStop(0.55, '#1D4ED8');
      grad.addColorStop(1, '#60A5FA');
    } else if (alt > 40) {
      grad.addColorStop(0, '#1E40AF');
      grad.addColorStop(0.6, '#3B82F6');
      grad.addColorStop(1, '#BAE6FD');
    } else {
      grad.addColorStop(0, '#60A5FA');
      grad.addColorStop(0.55, '#BAE6FD');
      grad.addColorStop(1, '#F0F9FF');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle lab grid in low sky
    if (alt < 45) {
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.045)';
      ctx.lineWidth = 1;
      const step = 48;
      const ox = -((camera.x * camera.pixelsPerMeter) % step);
      for (let x = ox; x < width; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
    }

    // Wind streamlines when wind != 0
    if (Math.abs(snapshot.windSpeed) > 0.15) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1.5;
      const speedPx = snapshot.windSpeed * 28;
      for (let i = 0; i < 10; i++) {
        const y = ((i * 73 + 40) % (height * 0.72));
        const xBase = ((i * 197 + animTime * speedPx) % (width + 120) + (width + 120)) % (width + 120) - 60;
        ctx.beginPath();
        ctx.moveTo(xBase, y);
        ctx.lineTo(xBase + Math.sign(snapshot.windSpeed) * (24 + Math.abs(snapshot.windSpeed) * 10), y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Stars at high altitude (> 100m)
    if (alt > 90) {
      const alpha = Math.min(1, (alt - 90) / 50);
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
      for (let i = 0; i < 24; i++) {
        const sx = (i * 173) % width;
        const sy = (i * 97) % (height * 0.45);
        ctx.fillRect(sx, sy, 2, 2);
      }
    }
  }

  private drawBackstop(ctx: CanvasRenderingContext2D, camera: Camera2D): void {
    const p = camera.worldToScreen(PHYSICS_CONSTANTS.X_MIN, 0);
    const w = Math.max(14, camera.pixelsPerMeter * 1.4);
    const h = Math.max(18, camera.pixelsPerMeter * 1.8);
    ctx.save();
    ctx.fillStyle = '#EAB308';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.fillRect(p.x - w, p.y - h, w, h);
    ctx.strokeRect(p.x - w, p.y - h, w, h);
    ctx.fillStyle = INK;
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('草垛 -15m', p.x - w * 0.5, p.y - h - 6);
    ctx.restore();
  }

  private drawMilestone(
    ctx: CanvasRenderingContext2D,
    camera: Camera2D,
    ms: MilestoneDef,
    reached: boolean
  ): void {
    const base = camera.worldToScreen(ms.distance, 0);
    const ppm = camera.pixelsPerMeter;
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;

    const fill = reached ? 'rgba(16, 185, 129, 0.32)' : 'rgba(100, 116, 139, 0.28)';
    ctx.fillStyle = fill;

    switch (ms.visualKind) {
      case 'sandbox': {
        const w = Math.max(24, ppm * 4);
        const h = Math.max(8, ppm * 0.45);
        ctx.fillStyle = '#FDE68A';
        ctx.fillRect(base.x - w * 0.5, base.y - h, w, h);
        ctx.strokeRect(base.x - w * 0.5, base.y - h, w, h);
        break;
      }
      case 'wall': {
        const w = Math.max(14, ppm * 1.2);
        const h = Math.max(28, ppm * 3.5);
        ctx.fillRect(base.x - w * 0.5, base.y - h, w, h);
        ctx.strokeRect(base.x - w * 0.5, base.y - h, w, h);
        break;
      }
      case 'shop': {
        const w = Math.max(30, ppm * 5);
        const h = Math.max(26, ppm * 4);
        ctx.fillRect(base.x - w * 0.5, base.y - h, w, h);
        ctx.strokeRect(base.x - w * 0.5, base.y - h, w, h);
        break;
      }
      case 'lake': {
        const w = Math.max(44, ppm * 12);
        const h = Math.max(7, ppm * 0.4);
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(base.x - w * 0.5, base.y - h * 0.3, w, h);
        ctx.strokeRect(base.x - w * 0.5, base.y - h * 0.3, w, h);
        break;
      }
      case 'bridge': {
        const w = Math.max(50, ppm * 14);
        const h = Math.max(36, ppm * 9);
        ctx.beginPath();
        ctx.moveTo(base.x - w * 0.5, base.y);
        ctx.quadraticCurveTo(base.x, base.y - h, base.x + w * 0.5, base.y);
        ctx.stroke();
        break;
      }
      case 'tower': {
        const w = Math.max(22, ppm * 5);
        const h = Math.max(64, ppm * 22);
        ctx.beginPath();
        ctx.moveTo(base.x - w * 0.5, base.y);
        ctx.lineTo(base.x, base.y - h);
        ctx.lineTo(base.x + w * 0.5, base.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        break;
      }
    }

    // Landmark sign label
    ctx.fillStyle = reached ? '#047857' : INK;
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${ms.name} ${ms.distance}m`, base.x, base.y - Math.max(20, Math.min(72, ppm * 4.2)) - 8);
    ctx.restore();
  }

  private drawRulerTicks(
    ctx: CanvasRenderingContext2D,
    camera: Camera2D,
    minX: number,
    maxX: number
  ): void {
    const step = camera.pixelsPerMeter < 8 ? 50 : 10;
    const start = Math.floor(Math.max(-10, minX) / step) * step;
    const end = Math.ceil(maxX / step) * step;

    ctx.save();
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';

    for (let x = start; x <= end; x += step) {
      const p = camera.worldToScreen(x, 0);
      const isMajor = x % 50 === 0;
      const tickH = isMajor ? 14 : 8;
      ctx.lineWidth = isMajor ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x, p.y + tickH);
      ctx.stroke();
      ctx.fillText(`${x}m`, p.x, p.y + tickH + 13);
    }
    ctx.restore();
  }

  private drawLaunchpadAndWindsock(
    ctx: CanvasRenderingContext2D,
    camera: Camera2D,
    snapshot: SimSnapshot,
    animTime: number
  ): void {
    const pad = camera.worldToScreen(0, 0);
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;

    // Launchpad base plate
    ctx.fillStyle = '#475569';
    ctx.fillRect(pad.x - 18, pad.y - 6, 36, 8);
    ctx.strokeRect(pad.x - 18, pad.y - 6, 36, 8);

    // Windsock pole at x = -2.2m
    const pole = camera.worldToScreen(-2.2, 0);
    const poleH = Math.max(24, camera.pixelsPerMeter * 2.2);
    ctx.beginPath();
    ctx.moveTo(pole.x, pole.y);
    ctx.lineTo(pole.x, pole.y - poleH);
    ctx.stroke();

    // Windsock cone reacting to windSpeed
    const wind = snapshot.windSpeed;
    const dir = wind === 0 ? 0 : Math.sign(wind);
    const strength = Math.min(1, Math.abs(wind) / 3);
    const flutter = Math.sin(animTime * (4 + strength * 10)) * (2 + strength * 3);
    const sockLen = 14 + strength * 22;

    ctx.fillStyle = '#F97316';
    ctx.beginPath();
    ctx.moveTo(pole.x, pole.y - poleH + 2);
    ctx.lineTo(pole.x + dir * sockLen, pole.y - poleH + 6 + (1 - strength) * 14 + flutter);
    ctx.lineTo(pole.x + dir * sockLen, pole.y - poleH + 12 + (1 - strength) * 14 + flutter);
    ctx.lineTo(pole.x, pole.y - poleH + 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawRecordFlag(
    ctx: CanvasRenderingContext2D,
    camera: Camera2D,
    bestDist: number,
    windSpeed: number,
    animTime: number
  ): void {
    const p = camera.worldToScreen(bestDist, 0);
    const poleH = Math.max(26, Math.min(48, camera.pixelsPerMeter * 2.1));
    const wave = Math.sin(animTime * 6) * 2.5;
    const dir = windSpeed < -0.2 ? -1 : 1;

    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x, p.y - poleH);
    ctx.stroke();

    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - poleH);
    ctx.lineTo(p.x + dir * 22, p.y - poleH + 6 + wave);
    ctx.lineTo(p.x, p.y - poleH + 13);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#B45309';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`纪录 ${bestDist.toFixed(1)}m`, p.x, p.y - poleH - 6);
    ctx.restore();
  }

  private drawTrail(
    ctx: CanvasRenderingContext2D,
    camera: Camera2D,
    trail: readonly { x: number; y: number }[],
    color: string,
    dash: number[],
    lineWidth: number
  ): void {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i < trail.length; i++) {
      const pt = camera.worldToScreen(trail[i].x, trail[i].y);
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawAimGuide(
    ctx: CanvasRenderingContext2D,
    camera: Camera2D,
    snapshot: SimSnapshot
  ): void {
    const origin = camera.worldToScreen(0, 0.25);
    const radius = Math.max(54, camera.pixelsPerMeter * 2.6);
    const angleRad = (snapshot.launchParams.angleDeg * Math.PI) / 180;

    ctx.save();
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, radius, -Math.PI * 0.47, -Math.PI * 0.08);
    ctx.stroke();

    // Aim ray
    ctx.setLineDash([]);
    ctx.strokeStyle = '#F97316';
    ctx.lineWidth = 2.5;
    const tipX = origin.x + Math.cos(angleRad) * (radius + 14);
    const tipY = origin.y - Math.sin(angleRad) * (radius + 14);
    ctx.beginPath();
    ctx.moveTo(origin.x, origin.y);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    // Drag handle dot
    ctx.fillStyle = '#F97316';
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.arc(tipX, tipY, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = INK;
    ctx.font = 'bold 13px monospace';
    ctx.fillText(`${Math.round(snapshot.launchParams.angleDeg)}°`, tipX + 12, tipY - 4);
    ctx.restore();
  }
}
