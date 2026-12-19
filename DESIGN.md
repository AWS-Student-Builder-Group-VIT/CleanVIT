---
name: CleanVIT
version: 1
tokens:
  color:
    brand-50: "#fff7eb"
    brand-100: "#ffebcc"
    brand-200: "#ffd699"
    brand-400: "#ffad33"   # amber on navy (labels in the header band)
    brand-500: "#ff9900"   # AWS amber: primary, always with navy text
    brand-600: "#e08600"   # icons on white
    brand-700: "#a35f00"   # amber TEXT on white (links, active tab)
    ink: "#161d26"         # AWS Grey 850: text, header band, room tiles
    muted: "#545b64"       # supporting text
    line: "#e3e5e8"        # hairlines, dividers
    sand: "#f7f8fa"        # page background
    canvas: "#ffffff"      # cards
    aws-blue: "#42b4ff"    # Waiting (sky-50 / sky-800 for badges)
    aws-purple: "#ad5cff"  # Assigned / Cleaning (purple-50 / purple-800)
    aws-mint: "#00e582"    # Done (emerald-50 / emerald-800)
    aws-magenta: "#ff57e9" # Needs attention: late, couldn't clean, slot full (fuchsia-50 / fuchsia-800)
    cancelled: "stone-100 / stone-700"
  font:
    family: "Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
    scale: { display: "28/700", h1: "22/700", h2: "18/600", title: "16/600", body: "15/400", small: "13/500", caption: "12/500", badge: "11/600" }
  radius: { sm: 10, md: 14, card: 20, sheet: 28, pill: 9999 }
  spacing: [4, 8, 12, 16, 20, 24, 32, 40]
  shadow:
    card: "0 1px 2px rgba(35,26,22,.04), 0 4px 16px rgba(35,26,22,.06)"
    sheet: "0 -8px 32px rgba(35,26,22,.12)"
---

# CleanVIT design

## 1. Visual theme and atmosphere
AWS Student Builder Group look: light grey page, white cards, a navy header band, one amber action per screen. Feels like a helpful
warden, not a government form. Big touch targets, short words, status always visible at a glance.
Mobile first (360–430 px wide); desktop is the same column, centred, max 480 px — except the
supervisor and Director dashboards, which go wide.

## 2. Colour roles
| Role | Token | Use |
|---|---|---|
| Primary action | brand-500 + ink text | The one main button per screen, active tab, selected slot |
| Primary pressed | brand-400 | Pressed / hover |
| Accent surface | brand-50 + brand-700 text | Hero card, selected chips, info banners |
| Page | sand | Every screen background |
| Card | canvas | All content blocks |
| Text | ink / muted | Headings and body / supporting lines |
| Hairline | line | Dividers, input borders, card outline |
| Status | success, warning, danger (+ -bg) | Request status badges only — never decoration |

Status mapping: Waiting = blue · Assigned / Cleaning = purple · Done / Confirmed = mint · Late / couldn't clean = magenta · Cancelled = grey ·
Cancelled / Reported / Could not complete = danger.

## 3. Typography
One family, Plus Jakarta Sans. Display 28/700 only for the greeting or one big number.
Screen title h1 22/700. Card titles 16/600. Body 15/400, line-height 1.5. Labels and meta 13/500 muted.
Badges 11/600, sentence case (never ALL CAPS). Numbers in tables use tabular figures.

## 4. Components
- **Primary button**: brand-500 (amber), navy text, 52 px tall, radius md (14), full width on mobile, 16/600. One per screen.
- **Secondary button**: white, 1px line border, ink text, same size. Destructive secondary uses danger text.
- **Card**: canvas, radius card (20), padding 20, shadow card, no coloured edge stripes.
- **Hero request card** (student home): brand-50 fill, radius card, shows status badge, room, slot,
  housekeeper name + ID, and a 4-step tracker (Requested → Assigned → Cleaning → Done).
- **Step tracker**: 4 dots joined by a 2px line; done = brand-500 filled, current = brand ring, future = line.
- **Slot chip**: pill, 44 px tall; free = white + line border; selected = brand-500 + navy text;
  full = sand + muted text with "Full"; shows "3/5 left" in caption.
- **Status badge**: pill, 11/600, role colour text on its -bg.
- **Bottom tab bar** (student): Home · History · Profile; 64 px + safe area; active = brand-700 icon + label.
- **Input**: 52 px, radius sm (10), 1px line border → 2px brand-500 on focus; label above, 13/500.
- **Bottom sheet** (assign housekeeper, cancel with reason): radius sheet on top corners, shadow sheet, drag handle.
- **Stat tile** (supervisor / Director): canvas card, caption label, 28/700 number, small trend line under.
- **Slot usage bar**: 8 px tall pill track in brand-50, fill brand-500; magenta when full (5/5).

## 5. Layout
8-pt grid. Screen padding 20. Gap between cards 16. Section titles 24 above, 12 below.
Student screens: single column + bottom tabs. Supervisor: list with sticky filters on mobile,
two-column (queue + detail) on ≥ 1024 px. Director: stat tiles row, then sortable hostel table.

## 6. Depth
Only two levels: flat cards (shadow card) and sheets/dialogs (shadow sheet). No glows, no gradients
except the navy (ink) header band with rounded bottom corners on student home and the phone staff headers.

## 7. Do and don't
- Do keep one amber button per screen; never white text on amber; everything else secondary.
- Do show status with a badge AND words, never colour alone.
- Do use the student's room and slot in headings ("Room 418 · Today 10:00").
- Don't use blue, purple, mint or magenta for anything except its status job.
- Don't put coloured side stripes on cards; use the badge.
- Don't use ALL CAPS, exclamation marks, or "please" in UI copy.
- Don't go below 44 px for anything tappable.

## 8. Responsive
< 480 px: full-width buttons, bottom tabs. 480–1023 px: centred 480 px column.
≥ 1024 px: supervisor two-pane, Director full-width table. Respect safe-area insets (TWA / APK).

## 9. Agent prompt guide
"Build the CleanVIT <screen> using DESIGN.md: sand page, white 20-radius cards, Plus Jakarta Sans,
one amber brand-500 primary button with navy text, status badges from the status mapping, 44 px+ touch targets."
Ready prompts:
- Student home: greeting, hero request card with step tracker, "Book a cleaning" primary button, bottom tabs.
- History: filter pills (All · Done · Cancelled), list of request cards with date, type, status badge, rating stars.
- Supervisor today: stat tiles (Waiting, Assigned, Done), slot usage bars per time slot, queue list with Assign.
