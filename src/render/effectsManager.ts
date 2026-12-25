import type { GameEvent, SimSnapshot } from '../types/contracts';
import type { Camera2D } from './camera2d';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  gravity: number;
}

interface BannerNotice {
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

/**
 * Presentation-only effects & particle manager.
 * Strictly consumes SimSnapshot & GameEvent[] read-only; hit-stop only affects
 * visual timers and NEVER touches physics or simulation state.
 */
export class EffectsManager {
  private particles: Particle[] = [];
  private banners: BannerNotice[] = [];
  private shakeTime = 0;
  private shakeIntensity = 0;
  private hitStopTimer = 0;

  reset(): void {
    this.particles = [];
    this.banners = [];
    this.shakeTime = 0;
    this.shakeIntensity = 0;
    this.hitStopTimer = 0;
  }

  consumeEvents(events: readonly GameEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'ignition':
          this.shakeTime = 0.16;
          this.shakeIntensity = 4;
          break;
        case 'water_empty':
          this.spawnBurst(ev.x, ev.y, 14, '#FFFFFF', 4, 0.55, 1.5);
          break;
        case 'burst':
          this.hitStopTimer = 0.045;
          this.shakeTime = 0.35;
          this.shakeIntensity = 10;
          this.spawnBurst(ev.x, ev.y + 0.2, 28, '#38BDF8', 9, 0.9, 9.8);
          // Fake rigidbody nose cone flying off
          this.particles.push({
            x: ev.x,
            y: ev.y + 0.3,
            vx: ev.noseLaunchVx,
            vy: ev.noseLaunchVy,
            life: 1.2,
            maxLife: 1.2,
            size: 8,
            color: '#F97316',
            gravity: 9.81,
          });
          this.pushBanner('BOOM! 爆瓶！', '#EF4444', 1.4);
          break;
        case 'bottle_split':
          this.hitStopTimer = 0.04;
          this.shakeTime = 0.25;
          this.shakeIntensity = 7;
          this.spawnBurst(ev.x, ev.y, 18, '#FDE047', 7, 0.8, 9.8);
          this.pushBanner('胶带崩断！腰斩！', '#F59E0B', 1.5);
          break;
        case 'fin_snap':
          this.hitStopTimer = 0.035;
          this.shakeTime = 0.18;
          this.shakeIntensity = 5;
          this.spawnBurst(ev.x, ev.y, 12, '#D99B52', 6, 1.0, 5.5);
          this.pushBanner('尾翼撕断！', '#EF4444', 1.4);
          break;
        case 'stage_deploy':
          this.spawnBurst(ev.x, ev.y, 16, ev.perfect ? '#FACC15' : '#38BDF8', 5, 0.65, 1.0);
          this.pushBanner(
            ev.perfect ? 'PERFECT DEPLOY! 完美展开！' : '二段滑翔翼展开！',
            ev.perfect ? '#F59E0B' : '#0EA5E9',
            1.6
          );
          break;
        case 'nose_crumple':
          this.spawnBurst(ev.x, 0.1, 20, '#F8FAFC', 5, 0.75, 4.0);
          break;
        case 'bounce':
          this.spawnBurst(ev.x, 0.05, 8, '#52B788', 4, 0.45, 9.8);
          break;
        case 'cross_best_record':
          this.pushBanner('NEW RECORD! 突破纪录！', '#F59E0B', 1.8);
          break;
        case 'milestone_passed':
          this.pushBanner(`飞越 ${ev.name} (${ev.distance}m)!`, '#10B981', 1.8);
          break;
      }
    }
  }

  private spawnBurst(
    x: number,
    y: number,
    count: number,
    color: string,
    speed: number,
    life: number,
    gravity: number
  ): void {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (i % 3) * 0.2;
      const spd = speed * (0.45 + ((i * 37) % 10) / 14);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + speed * 0.25,
        life,
        maxLife: life,
        size: 3 + (i % 4),
        color,
        gravity,
      });
    }
  }

  private pushBanner(text: string, color: string, life: number): void {
    this.banners.push({ text, color, life, maxLife: life });
    if (this.banners.length > 3) this.banners.shift();
  }

  update(snapshot: SimSnapshot, dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - safeDt);
      return;
    }

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - safeDt);
    }

    // Continuous water exhaust plume during water_thrust
    if (snapshot.phase === 'flight' && snapshot.flightStage === 'water_thrust') {
      const backX = -Math.cos(snapshot.theta);
      const backY = -Math.sin(snapshot.theta);
      for (let i = 0; i < 3; i++) {
        const spread = (i - 1) * 0.25;
        this.particles.push({
          x: snapshot.x + backX * 0.15,
          y: Math.max(0.05, snapshot.y + backY * 0.15),
          vx: snapshot.vx * 0.2 + (backX + spread * backY) * 10,
          vy: snapshot.vy * 0.2 + (backY - spread * backX) * 10,
          life: 0.35,
          maxLife: 0.35,
          size: 3.5,
          color: i === 1 ? '#E0F2FE' : '#38BDF8',
          gravity: 9.81,
        });
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= safeDt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= p.gravity * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      if (p.y < 0) {
        p.y = 0;
        p.vy = -p.vy * 0.25;
        p.vx *= 0.6;
      }
    }

    // Update banners
    for (let i = this.banners.length - 1; i >= 0; i--) {
      this.banners[i].life -= safeDt;
      if (this.banners[i].life <= 0) {
        this.banners.splice(i, 1);
      }
    }
  }

  getShakeOffset(animTime: number): { x: number; y: number } {
    if (this.shakeTime <= 0) return { x: 0, y: 0 };
    const amp = this.shakeIntensity * (this.shakeTime / 0.35);
    return {
      x: Math.sin(animTime * 90) * amp,
      y: Math.cos(animTime * 110) * amp,
    };
  }

  draw(ctx: CanvasRenderingContext2D, camera: Camera2D, width: number): void {
    ctx.save();
    for (const p of this.particles) {
      const pt = camera.worldToScreen(p.x, p.y);
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Floating event banners
    if (this.banners.length > 0) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = 'bold 20px sans-serif';
      this.banners.forEach((b, idx) => {
        const alpha = Math.min(1, (b.life / b.maxLife) * 2.5);
        const y = 92 + idx * 34;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
        const textW = ctx.measureText(b.text).width + 28;
        ctx.beginPath();
        ctx.roundRect(width * 0.5 - textW * 0.5, y - 22, textW, 30, 8);
        ctx.fill();
        ctx.fillStyle = b.color;
        ctx.fillText(b.text, width * 0.5, y);
      });
      ctx.restore();
    }
  }
}
