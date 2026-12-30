import { useId, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

// Our own drawings, in the app's colours: burnt orange, AWS amber and VIT blue with a dark outline.
const INK = '#33251d'
const ORANGE = '#c2410c'
const AMBER = '#ff9900'
const HONEY = '#ffd699'
const BLUE = '#2e3191'
const SKY = '#a9c4f5'
const PALE = '#e4edff'
const SKIN = '#c98d62'

/** An arm or leg: a thick rounded line with an outline. */
function Limb({ d, color, width = 20 }: { d: string; color: string; width?: number }) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={INK} strokeWidth={width + 6} />
      <path d={d} stroke={color} strokeWidth={width} />
    </g>
  )
}

const Star = ({ x, y, s = 1, color = AMBER }: { x: number; y: number; s?: number; color?: string }) => (
  <path d="M0-10Q1.500-1.500 10 0Q1.500 1.500 0 10Q-1.500 1.500-10 0Q-1.500-1.500 0-10Z" transform={`translate(${x} ${y}) scale(${s})`} fill={color} />
)

/** The housekeeper with a mop and a bucket, waving. */
export function Housekeeper({ className, blob = true }: { className?: string; blob?: boolean }) {
  return (
    <svg viewBox="0 0 320 320" className={className} aria-hidden>
      {blob && <path d="M56 92C88 34 154 14 214 34S306 104 298 172 246 280 168 284 34 254 24 188 34 130 56 92Z" fill={HONEY} opacity=".75" />}
      <ellipse cx="164" cy="298" rx="124" ry="13" fill={INK} opacity=".12" />
      <Star x={52} y={64} s={1.3} color={ORANGE} />
      <Star x={272} y={64} s={0.9} color={BLUE} />
      <Star x={36} y={150} s={0.7} />

      {/* Legs and shoes */}
      <Limb d="M142 214L138 276" color={BLUE} width={26} />
      <Limb d="M182 214L188 276" color={BLUE} width={26} />
      <g fill={INK}>
        <path d="M116 296Q114 279 134 278L152 279Q155 288 153 296Z" />
        <path d="M174 296Q172 288 175 279L194 278Q214 279 212 296Z" />
      </g>

      {/* Shirt, then dungarees on top */}
      <path d="M122 144Q162 126 204 144L208 214Q162 226 118 214Z" fill={AMBER} stroke={INK} strokeWidth="3.500" strokeLinejoin="round" />
      <path d="M136 164H190L196 190L206 222Q162 236 118 222L130 190Z" fill={BLUE} stroke={INK} strokeWidth="3.500" strokeLinejoin="round" />
      <g fill="none" stroke={BLUE} strokeWidth="9"><path d="M141 168L139 140M185 168L187 140" /></g>
      <circle cx="142" cy="170" r="4" fill={HONEY} /><circle cx="184" cy="170" r="4" fill={HONEY} />
      <path d="M147 186H179V198Q179 206 171 206H155Q147 206 147 198Z" fill="#454aad" stroke={INK} strokeWidth="2.500" />

      {/* Mop */}
      <g strokeLinecap="round">
        <path d="M92 88L72 262" stroke={INK} strokeWidth="11" /><path d="M92 88L72 262" stroke="#e0a868" strokeWidth="5" />
        <path d="M54 256H92L104 292Q98 299 91 292Q84 300 76 293Q68 301 60 293Q52 300 42 292Z" fill="#fff" stroke={INK} strokeWidth="3.500" strokeLinejoin="round" />
        <path d="M64 264L58 286M73 264V287M82 264L88 286" stroke={SKY} strokeWidth="3" />
        <path d="M54 256H92" stroke={ORANGE} strokeWidth="9" />
      </g>

      {/* Arm on the mop */}
      <Limb d="M128 156Q98 172 86 156" color={AMBER} width={18} />
      <circle cx="85" cy="150" r="13" fill={HONEY} stroke={INK} strokeWidth="3.500" />
      {/* Waving arm */}
      <g className="motion-safe:animate-art-wave" style={{ transformOrigin: '202px 158px' }}>
        <Limb d="M200 156Q238 160 244 116" color={AMBER} width={18} />
        <g fill={HONEY} stroke={INK} strokeWidth="3.500" strokeLinejoin="round">
          <path d="M232 108Q228 92 235 82Q240 77 243 84L244 76Q248 70 252 77L253 80Q258 74 261 82L260 100Q258 114 245 115Q235 114 232 108Z" />
          <path d="M234 105Q223 101 223 94Q226 88 236 95" />
        </g>
      </g>

      {/* Head */}
      <path d="M151 122H175V142Q163 152 151 142Z" fill="#b57a50" stroke={INK} strokeWidth="3.500" />
      <circle cx="125" cy="98" r="8" fill={SKIN} stroke={INK} strokeWidth="3.500" /><circle cx="201" cy="98" r="8" fill={SKIN} stroke={INK} strokeWidth="3.500" />
      <path d="M126 82Q126 52 163 52T200 82V98Q198 132 163 132T126 98Z" fill={SKIN} stroke={INK} strokeWidth="3.500" />
      <path d="M126 92L127 72H199L200 92Q193 88 192 78H134Q133 88 126 92Z" fill={INK} />
      <path d="M124 74Q122 36 163 34Q204 36 202 74Q162 64 124 74Z" fill={ORANGE} stroke={INK} strokeWidth="3.500" strokeLinejoin="round" />
      <path d="M122 75Q162 60 206 74Q222 80 220 86Q170 74 124 84Q118 80 122 75Z" fill="#a5360a" stroke={INK} strokeWidth="3.500" strokeLinejoin="round" />
      <Star x={163} y={52} s={0.95} color="#fff" />
      <g fill={INK}><ellipse cx="149" cy="99" rx="3.600" ry="4.800" /><ellipse cx="178" cy="99" rx="3.600" ry="4.800" /></g>
      <g fill={ORANGE} opacity=".35"><circle cx="139" cy="110" r="6" /><circle cx="188" cy="110" r="6" /></g>
      <path d="M150 110Q163 126 177 110Z" fill="#fff" stroke={INK} strokeWidth="3" strokeLinejoin="round" />

      {/* Bucket */}
      <path d="M224 244Q250 206 276 244" fill="none" stroke={INK} strokeWidth="4" />
      <path d="M220 246H280L273 294Q250 300 227 294Z" fill={SKY} stroke={INK} strokeWidth="3.500" strokeLinejoin="round" />
      <path d="M224 262H277L275 274H226Z" fill="#fff" opacity=".6" />
      <g fill="#fff" stroke={INK} strokeWidth="3"><circle cx="233" cy="242" r="9" /><circle cx="250" cy="238" r="12" /><circle cx="268" cy="243" r="8" /></g>
      <g fill={PALE} stroke={BLUE} strokeWidth="2"><circle cx="288" cy="214" r="7" /><circle cx="274" cy="196" r="4.500" /></g>
    </svg>
  )
}

/** The housekeeper in a hostel room, for the top of the student's Home card. Only decoration. */
export function RoomScene({ className }: { className?: string }) {
  const id = useId()
  return (
    <div className={cn('pointer-events-none relative aspect-[320/184]', className)} aria-hidden>
      <svg viewBox="0 0 320 184" className="absolute inset-0 size-full" fill="none" stroke={INK} strokeWidth="2.500" strokeLinecap="round" strokeLinejoin="round">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset=".45" stopColor="#f5c08d" />
            <stop offset="1" stopColor="#f5c08d" stopOpacity="0" />
          </linearGradient>
        </defs>
        {/* Wall and floor; the floor fades into the card */}
        <path d="M0 0H320V144H0Z" fill="#ffecd0" stroke="none" />
        <path d="M0 144H320V184H0Z" fill={`url(#${id})`} stroke="none" />
        <path d="M0 144H320" strokeWidth="2" />

        {/* Window */}
        <path d="M27 20H67V52H27Z" fill={PALE} /><path d="M47 20V52M27 36H67" />
        <path d="M20 17Q32 34 22 55M74 17Q62 34 72 55" stroke={ORANGE} strokeWidth="6" />

        {/* Bed */}
        <path d="M6 118Q6 113 11.500 113T17 118V166H6Z" fill="#e0a868" /><path d="M84 141H91V166H84Z" fill="#e0a868" />
        <path d="M17 143H85V158H17Z" fill="#fff" />
        <path d="M18 134Q18 130 23 130H33Q38 130 38 135V144H18Z" fill={HONEY} />
        <path d="M37 139Q41 133 50 134L79 136Q87 137 87 145V157H37Z" fill={BLUE} /><path d="M48 135V156M48 145H86" stroke={SKY} />

        {/* Shelf with books and a plant */}
        <path d="M240 36H249V62H240ZM249 30H259V62H249Z" fill={BLUE} /><path d="M240 36H249V62H240Z" fill={ORANGE} /><path d="M259 38H267V62H259Z" fill={AMBER} />
        <path d="M290 48Q278 38 282 29Q291 33 290 48Q292 31 301 29Q303 39 290 48Z" fill="#8fbf7f" /><path d="M282 48H298L295 62H285Z" fill={SKY} />
        <path d="M234 63H306" strokeWidth="5" />

        {/* Dustbin and a tied bag */}
        <path d="M252 130H283L280 161Q279 165 275 165H260Q256 165 255 161Z" fill={BLUE} /><path d="M262 137L263 158M268 137V158M274 137L272 158" stroke={SKY} />
        <g transform="rotate(-14 252 126)"><path d="M248 120H287V126H248Z" fill={ORANGE} /><path d="M262 120V115H273V120" /></g>
        <path d="M286 147L289 142L294 147" fill={HONEY} /><path d="M284 148Q292 143 297 150Q301 158 296 165H284Q279 158 284 148Z" fill={HONEY} />
      </svg>
      <Housekeeper blob={false} className="absolute inset-x-0 bottom-[2%] mx-auto h-[88%] w-auto" />
    </div>
  )
}

export type Service = 'Room' | 'Washroom' | 'Dustbin' | 'Corridor'

const pictures: Record<Service, ReactNode> = {
  Room: (
    <>
      <path d="M34 8H66V34H34Z" fill={PALE} /><path d="M50 8V34M34 21H66" />
      <path d="M28 6Q38 20 30 36M72 6Q62 20 70 36" stroke={ORANGE} strokeWidth="5" />
      <path d="M10 30Q10 26 15 26T20 30V68H10Z" fill="#e0a868" />
      <path d="M84 48H90V68H84Z" fill="#e0a868" />
      <path d="M20 50H85V63H20Z" fill="#fff" />
      <path d="M21 42Q21 38 26 38H36Q41 38 41 43V51H21Z" fill={HONEY} />
      <path d="M40 46Q44 41 52 42L80 44Q87 45 87 52V62H40Z" fill={BLUE} /><path d="M50 43V62M50 52H86" stroke={SKY} />
    </>
  ),
  Washroom: (
    <>
      <path d="M32 7H64V32H32Z" fill={PALE} /><path d="M39 24L50 13M47 26L57 16" stroke="#fff" strokeWidth="3" />
      <path d="M48 47V39Q48 35 53 35H58V40" stroke={INK} strokeWidth="5" />
      <path d="M16 47H80Q79 63 62 64H34Q17 63 16 47Z" fill="#fff" />
      <path d="M41 64H55L58 75H38Z" fill={SKY} />
      <path d="M58 44V52" stroke="#5b8def" strokeWidth="3.500" />
      <path d="M72 34H82V47H72Z" fill={AMBER} /><path d="M77 34V29H83" />
      <g fill={PALE} strokeWidth="1.800"><circle cx="24" cy="40" r="4.500" /><circle cx="32" cy="42" r="3" /><circle cx="19" cy="31" r="2.500" /></g>
    </>
  ),
  Dustbin: (
    <>
      <path d="M28 30H68L64 70Q63 74 58 74H38Q33 74 32 70Z" fill={BLUE} />
      <path d="M40 38L42 66M48 38V66M56 38L54 66" stroke={SKY} strokeWidth="3" />
      <g transform="rotate(-14 26 26)"><path d="M23 19H73V27H23Z" fill={ORANGE} /><path d="M41 19V13H55V19" /></g>
      <path d="M70 52Q80 46 86 54Q92 64 86 74H70Q64 64 70 52Z" fill={HONEY} /><path d="M73 51L77 44L83 51" fill={HONEY} />
    </>
  ),
  Corridor: (
    <>
      <path d="M8 6H88V74H8Z" fill="#fff4e5" />
      <path d="M8 74L34 52H62L88 74Z" fill={SKY} />
      <path d="M34 20H62V52H34Z" fill={PALE} /><path d="M8 6L34 20M88 6L62 20" />
      <path d="M43 32Q43 27 48 27T53 32V52H43Z" fill={AMBER} />
      <path d="M14 26L25 29V59L14 69Z" fill={ORANGE} /><path d="M82 26L71 29V59L82 69Z" fill={ORANGE} />
      <path d="M44 58L38 68M54 58L58 64" stroke="#fff" strokeWidth="3" />
    </>
  ),
}

/** Small picture for one kind of cleaning. */
export function ServiceArt({ service, className }: { service: Service; className?: string }) {
  return (
    <svg viewBox="0 0 96 80" className={className} fill="none" stroke={INK} strokeWidth="2.500" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {pictures[service]}
      <g stroke="none"><Star x={88} y={14} s={0.65} /><Star x={9} y={16} s={0.45} color={ORANGE} /></g>
    </svg>
  )
}

export type Step = 'pick' | 'time' | 'done'

const steps: Record<Step, ReactNode> = {
  // A phone with a list, one line ticked
  pick: (
    <>
      <path d="M28 6H68Q73 6 73 11V69Q73 74 68 74H28Q23 74 23 69V11Q23 6 28 6Z" fill={BLUE} />
      <path d="M29 14H67V64H29Z" fill="#fff" />
      <path d="M33 20H43V30H33Z" fill={AMBER} /><path d="M35.500 25L37.500 27.500L41 22.500" stroke="#fff" />
      <path d="M33 35H43V45H33ZM33 50H43V60H33Z" fill={PALE} />
      <path d="M49 25H62M49 40H62M49 55H58" stroke={SKY} strokeWidth="3.500" />
      <path d="M44 69H52" stroke="#fff" />
    </>
  ),
  // A calendar with a clock
  time: (
    <>
      <path d="M14 14H70V66H14Z" fill="#fff" /><path d="M14 14H70V28H14Z" fill={ORANGE} />
      <path d="M28 8V19M56 8V19" strokeWidth="4" />
      <path d="M22 35H30V42H22ZM38 35H46V42H38ZM22 49H30V56H22Z" fill={HONEY} /><path d="M54 35H62V42H54Z" fill={PALE} />
      <circle cx="66" cy="56" r="17" fill={PALE} /><path d="M66 45V56L74 60" stroke={BLUE} strokeWidth="3.500" />
    </>
  ),
  // A clean bed under a big tick
  done: (
    <>
      <path d="M10 34H16V72H10ZM80 54H86V72H80Z" fill="#e0a868" />
      <path d="M16 56H81V67H16Z" fill="#fff" /><path d="M17 48Q17 44 22 44H31Q36 44 36 49V57H17Z" fill={HONEY} />
      <path d="M35 52Q39 47 47 48L76 50Q83 51 83 57V66H35Z" fill={BLUE} />
      <circle cx="56" cy="25" r="18" fill={AMBER} /><path d="M47 26L54 33L66 18" stroke="#fff" strokeWidth="5.500" />
    </>
  ),
}

/** Small picture for one step of a request, on the landing page. */
export function StepArt({ step, className }: { step: Step; className?: string }) {
  return (
    <svg viewBox="0 0 96 80" className={className} fill="none" stroke={INK} strokeWidth="2.500" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {steps[step]}
      <g stroke="none"><Star x={88} y={12} s={0.65} color={BLUE} /><Star x={8} y={12} s={0.45} color={ORANGE} /></g>
    </svg>
  )
}

/** Faint line drawings of bottles, drops and brushes, to go behind things. */
export function Doodles({ className }: { className?: string }) {
  const id = useId()
  return (
    <svg className={cn('pointer-events-none absolute inset-0 size-full text-brand-500 opacity-[0.09]', className)} aria-hidden>
      <defs>
        <pattern id={id} width="170" height="170" patternUnits="userSpaceOnUse">
          <g fill="none" stroke="currentColor" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 30H36V24H18M24 30V38Q14 42 14 52V72H42V52Q42 42 32 38V30M14 56H42" />
            <path d="M100 18Q114 36 100 44Q86 36 100 18Z" />
            <path d="M140 60L118 94M112 90L126 99L118 118L96 104ZM104 109L108 101M111 114L115 105" />
            <path d="M30 112H66L62 144H34ZM30 112Q48 88 66 112" />
            <path d="M146 134Q148 142 156 144Q148 146 146 154Q144 146 136 144Q144 142 146 134Z" />
            <circle cx="70" cy="66" r="7" /><circle cx="84" cy="78" r="4" /><circle cx="152" cy="22" r="5" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}

/** Soft colours behind the whole screen, orange at the top to a hint of VIT blue at the bottom. */
export const SoftBackdrop = () => <div aria-hidden className="student-backdrop fixed inset-0 -z-10" />
