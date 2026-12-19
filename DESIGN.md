---
name: CleanVIT
version: 1
tokens:
  color:
    coral-50: "#fdf3ee"
    coral-100: "#fae0d5"
    coral-200: "#f5c4b3"
    coral-300: "#f0997b"
    coral-400: "#e47450"
    coral-500: "#d85a30"   # primary — one per screen
    coral-600: "#c04c25"   # primary pressed
    coral-700: "#993c1d"   # coral text on coral-50
    coral-800: "#712b13"
    ink: "#231a16"         # headings, body
    muted: "#6f625c"       # supporting text
    line: "#efe7e3"        # hairlines, dividers
    sand: "#faf6f3"        # page background
    canvas: "#ffffff"      # cards
    success: "#1d9e75"     # done / confirmed
    success-bg: "#e1f5ee"
    warning: "#ba7517"     # waiting / backup slot
    warning-bg: "#faeeda"
    danger: "#c0392b"      # cancelled / reported
    danger-bg: "#fcebeb"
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
Warm, calm, hostel-friendly. Sand page, white cards, one coral action per screen. Feels like a helpful
warden, not a government form. Big touch targets, short words, status always visible at a glance.
Mobile first (360–430 px wide); desktop is the same column, centred, max 480 px — except the
supervisor and Director dashboards, which go wide.

## 2. Colour roles
| Role | Token | Use |
|---|---|---|
| Primary action | coral-500 | The one main button per screen, active tab, selected slot |
| Primary pressed | coral-600 | Pressed / hover |
| Accent surface | coral-50 + coral-700 text | Hero card, selected chips, info banners |
| Page | sand | Every screen background |
| Card | canvas | All content blocks |
| Text | ink / muted | Headings and body / supporting lines |
| Hairline | line | Dividers, input borders, card outline |
| Status | success, warning, danger (+ -bg) | Request status badges only — never decoration |

Status mapping: Waiting = warning · Assigned / Cleaning = coral · Done / Confirmed = success ·
Cancelled / Reported / Could not complete = danger.

## 3. Typography
One family, Plus Jakarta Sans. Display 28/700 only for the greeting or one big number.
Screen title h1 22/700. Card titles 16/600. Body 15/400, line-height 1.5. Labels and meta 13/500 muted.
Badges 11/600, sentence case (never ALL CAPS). Numbers in tables use tabular figures.

## 4. Components
- **Primary button**: coral-500, white text, 52 px tall, radius md (14), full width on mobile, 16/600. One per screen.
- **Secondary button**: white, 1px line border, ink text, same size. Destructive secondary uses danger text.
- **Card**: canvas, radius card (20), padding 20, shadow card, no coloured edge stripes.
- **Hero request card** (student home): coral-50 fill, radius card, shows status badge, room, slot,
  housekeeper name + ID, and a 4-step tracker (Requested → Assigned → Cleaning → Done).
- **Step tracker**: 4 dots joined by a 2px line; done = coral-500 filled, current = coral ring, future = line.
- **Slot chip**: pill, 44 px tall; free = white + line border; selected = coral-500 + white text;
  full = sand + muted text with "Full"; shows "3/5 left" in caption.
- **Status badge**: pill, 11/600, role colour text on its -bg.
- **Bottom tab bar** (student): Home · History · Profile; 64 px + safe area; active = coral-500 icon + label.
- **Input**: 52 px, radius sm (10), 1px line border → 2px coral-500 on focus; label above, 13/500.
- **Bottom sheet** (assign housekeeper, cancel with reason): radius sheet on top corners, shadow sheet, drag handle.
- **Stat tile** (supervisor / Director): canvas card, caption label, 28/700 number, small trend line under.
- **Slot usage bar**: 8 px tall pill track in coral-50, fill coral-500; turns warning at 4/5, danger at 5/5.

## 5. Layout
8-pt grid. Screen padding 20. Gap between cards 16. Section titles 24 above, 12 below.
Student screens: single column + bottom tabs. Supervisor: list with sticky filters on mobile,
two-column (queue + detail) on ≥ 1024 px. Director: stat tiles row, then sortable hostel table.

## 6. Depth
Only two levels: flat cards (shadow card) and sheets/dialogs (shadow sheet). No glows, no gradients
except an optional subtle coral-50 → canvas wash behind the student greeting.

## 7. Do and don't
- Do keep one coral button per screen; everything else secondary.
- Do show status with a badge AND words, never colour alone.
- Do use the student's room and slot in headings ("Room 418 · Today 10:00").
- Don't use blue as a brand colour (the PDF mock is blue — CleanVIT stays coral).
- Don't put coloured side stripes on cards; use the badge.
- Don't use ALL CAPS, exclamation marks, or "please" in UI copy.
- Don't go below 44 px for anything tappable.

## 8. Responsive
< 480 px: full-width buttons, bottom tabs. 480–1023 px: centred 480 px column.
≥ 1024 px: supervisor two-pane, Director full-width table. Respect safe-area insets (TWA / APK).

## 9. Agent prompt guide
"Build the CleanVIT <screen> using DESIGN.md: sand page, white 20-radius cards, Plus Jakarta Sans,
one coral-500 primary button, status badges from the status mapping, 44 px+ touch targets."
Ready prompts:
- Student home: greeting, hero request card with step tracker, "Book a cleaning" primary button, bottom tabs.
- History: filter pills (All · Done · Cancelled), list of request cards with date, type, status badge, rating stars.
- Supervisor today: stat tiles (Waiting, Assigned, Done), slot usage bars per time slot, queue list with Assign.
