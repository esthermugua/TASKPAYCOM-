interface ParticleSpec {
  left: string;
  top: string;
  size: number;
  color: string;
  dur: string;
  delay: string;
  dx: string;
}

const AMBIENT_PARTICLES: ParticleSpec[] = [
  { left: '8%', top: '76%', size: 3, color: '#00D98B', dur: '17s', delay: '0s', dx: '18px' },
  { left: '19%', top: '84%', size: 2.5, color: '#38BDF8', dur: '21s', delay: '-4s', dx: '-14px' },
  { left: '34%', top: '72%', size: 2, color: '#8B5CF6', dur: '19s', delay: '-9s', dx: '12px' },
  { left: '52%', top: '88%', size: 3, color: '#00D98B', dur: '23s', delay: '-2s', dx: '-16px' },
  { left: '68%', top: '78%', size: 2.5, color: '#38BDF8', dur: '18s', delay: '-7s', dx: '15px' },
  { left: '81%', top: '85%', size: 2, color: '#8B5CF6', dur: '22s', delay: '-11s', dx: '-12px' },
  { left: '91%', top: '74%', size: 3, color: '#00D98B', dur: '20s', delay: '-5s', dx: '-18px' },
];

export function AmbientBackdrop() {
  return (
    <div
      className="no-print fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#050A12]"
      aria-hidden="true"
    >
      {/* Aurora Orbs matching taskpaycom.vercel.app */}
      <div
        className="tp-aurora-a absolute -top-[18%] -left-[12%] w-[58vw] max-w-[880px] aspect-square rounded-full"
        style={{
          background: 'radial-gradient(circle, rgba(0, 217, 139, 0.2) 0%, rgba(0, 217, 139, 0.06) 42%, transparent 72%)',
          filter: 'blur(72px)',
        }}
      />
      <div
        className="tp-aurora-b absolute top-[6%] -right-[14%] w-[54vw] max-w-[820px] aspect-square rounded-full"
        style={{
          background: 'radial-gradient(circle, rgba(56, 189, 248, 0.16) 0%, rgba(139, 92, 246, 0.09) 44%, transparent 74%)',
          filter: 'blur(80px)',
        }}
      />
      <div
        className="tp-aurora-c absolute top-[38%] -left-[10%] w-[50vw] max-w-[760px] aspect-square rounded-full"
        style={{
          background: 'radial-gradient(circle, rgba(139, 92, 246, 0.15) 0%, rgba(56, 189, 248, 0.05) 48%, transparent 74%)',
          filter: 'blur(84px)',
        }}
      />
      <div
        className="tp-aurora-a absolute -bottom-[22%] right-[6%] w-[56vw] max-w-[860px] aspect-square rounded-full"
        style={{
          background: 'radial-gradient(circle, rgba(0, 217, 139, 0.14) 0%, rgba(56, 189, 248, 0.06) 46%, transparent 74%)',
          filter: 'blur(84px)',
        }}
      />

      {/* Masked Subtle Grid */}
      <div
        className="absolute inset-0 subtle-grid opacity-75"
        style={{
          maskImage: 'radial-gradient(ellipse 85% 75% at 50% 35%, #000 18%, rgba(0,0,0,0.35) 60%, transparent 100%)',
          WebkitMaskImage: 'radial-gradient(ellipse 85% 75% at 50% 35%, #000 18%, rgba(0,0,0,0.35) 60%, transparent 100%)',
        }}
      />

      {/* Flowing Emerald / Cyan / Violet SVG Ribbons & Pulsing Node Dots */}
      <svg
        className="tp-wave-slow absolute inset-x-[-6%] top-[2%] w-[112%] h-[108%] opacity-85"
        viewBox="0 0 1440 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <linearGradient id="tp-wave-emerald" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#00D98B" stopOpacity="0" />
            <stop offset="28%" stopColor="#00D98B" stopOpacity="0.22" />
            <stop offset="62%" stopColor="#38BDF8" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="tp-wave-purple" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0" />
            <stop offset="35%" stopColor="#8B5CF6" stopOpacity="0.18" />
            <stop offset="72%" stopColor="#38BDF8" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#00D98B" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="tp-ribbon-fill-1" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#00D98B" stopOpacity="0.06" />
            <stop offset="50%" stopColor="#38BDF8" stopOpacity="0.035" />
            <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.05" />
          </linearGradient>
        </defs>
        <path
          d="M-60 320 C 220 210, 480 410, 760 290 C 1030 175, 1240 315, 1500 220 L 1500 440 C 1220 530, 990 365, 730 470 C 460 580, 200 410, -60 490 Z"
          fill="url(#tp-ribbon-fill-1)"
        />
        <path
          d="M-60 320 C 220 210, 480 410, 760 290 C 1030 175, 1240 315, 1500 220"
          stroke="url(#tp-wave-emerald)"
          strokeWidth="1.5"
        />
        <path
          d="M-60 365 C 240 265, 510 460, 790 340 C 1060 225, 1260 365, 1500 275"
          stroke="url(#tp-wave-purple)"
          strokeWidth="1"
          opacity="0.7"
        />
        <circle
          cx="320"
          cy="302"
          r="2.5"
          fill="#00D98B"
          className="tp-node-dot"
          style={{ ['--tp-dur' as string]: '7s', ['--tp-delay' as string]: '0s' }}
        />
        <circle
          cx="760"
          cy="290"
          r="3"
          fill="#38BDF8"
          className="tp-node-dot"
          style={{ ['--tp-dur' as string]: '8.5s', ['--tp-delay' as string]: '-2s' }}
        />
        <circle
          cx="1180"
          cy="255"
          r="2.5"
          fill="#8B5CF6"
          className="tp-node-dot"
          style={{ ['--tp-dur' as string]: '7.5s', ['--tp-delay' as string]: '-4s' }}
        />
      </svg>

      <svg
        className="tp-wave-slow-rev absolute inset-x-[-6%] top-[10%] w-[112%] h-[96%] opacity-70"
        viewBox="0 0 1440 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <linearGradient id="tp-wave-cyan" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="30%" stopColor="#38BDF8" stopOpacity="0.18" />
            <stop offset="70%" stopColor="#00D98B" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M-60 620 C 260 520, 560 720, 860 590 C 1140 470, 1300 600, 1500 510"
          stroke="url(#tp-wave-cyan)"
          strokeWidth="1.25"
        />
      </svg>

      {/* Subtle Floating Atmospheric Particles */}
      {AMBIENT_PARTICLES.map((p, idx) => (
        <span
          key={idx}
          className="tp-particle absolute rounded-full opacity-0"
          style={{
            left: p.left,
            top: p.top,
            width: `${p.size}px`,
            height: `${p.size}px`,
            backgroundColor: p.color,
            boxShadow: `0 0 10px ${p.color}`,
            ['--tp-dur' as string]: p.dur,
            ['--tp-delay' as string]: p.delay,
            ['--tp-dx' as string]: p.dx,
          }}
        />
      ))}
    </div>
  );
}
