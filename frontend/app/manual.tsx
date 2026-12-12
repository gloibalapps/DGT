import React, { useState } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { useTheme } from "@/src/theme";
import { useStore } from "@/src/store";
import { AppText, Card, IconButton } from "@/src/ui";

type Line = string;
interface Sect { icon: any; title: string; lines: Line[] }

function Accordion({ sect, open, onToggle }: { sect: Sect; open: boolean; onToggle: () => void }) {
  const { colors } = useTheme();
  return (
    <Card style={{ marginBottom: 12, padding: 0, overflow: "hidden" }}>
      <Pressable onPress={onToggle}
        style={{ flexDirection: "row", alignItems: "center", padding: 16 }}>
        <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: colors.surfaceAlt,
          alignItems: "center", justifyContent: "center", marginRight: 12 }}>
          <Ionicons name={sect.icon} size={20} color={colors.accent} />
        </View>
        <AppText variant="bodySemi" style={{ flex: 1 }}>{sect.title}</AppText>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={colors.dim} />
      </Pressable>
      {open ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 10 }}>
          {sect.lines.map((l, i) => (
            <View key={i} style={{ flexDirection: "row" }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent,
                marginTop: 7, marginRight: 10 }} />
              <AppText variant="body" color={colors.dim} style={{ flex: 1, lineHeight: 21 }}>{l}</AppText>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

export default function Manual() {
  const { colors } = useTheme();
  const router = useRouter();
  const { profile } = useStore();
  const isUS = profile?.country === "US";
  const [openIdx, setOpenIdx] = useState<number>(0);

  const taxSection: Sect = isUS
    ? {
        icon: "document-text",
        title: "Reports & your tax figures (US)",
        lines: [
          "Pick a report type, Period (today, this or last week, month or quarter, year to date, last year, or a custom range) and Provider at the top. The date range is shown right under them.",
          "Schedule C card estimates your gross receipts, car & truck expense, other expenses and net profit (Line 31).",
          "\u201CWhich method is better?\u201D compares the IRS standard mileage rate against your actual car costs and recommends the larger deduction.",
          "Your IRS Mileage Log lives here too — tap it to review the trips behind your business-use %.",
          "\u201CSet aside for taxes\u201D estimates self-employment tax (~15.3%) plus estimated federal and state income tax to save.",
          "Tap Accountant pack (PDF) under the Estimated net profit card to send every line to your accountant; Reports \u203A Driving \u203A Motor vehicle report exports your mileage log.",
          "Accountant pack: tap \u201CAccountant pack (PDF)\u201D under the Estimated net profit card on Reports \u203A Overview, pick a tax year or quarter, and send one PDF with your Schedule C summary, estimated tax, mileage log and every entry.",
        ],
      }
    : {
        icon: "document-text",
        title: "Reports & your tax figures (AU)",
        lines: [
          "Pick a report type, Period (today, this or last week, month or BAS quarter, financial year to date, last financial year, or a custom range) and Provider at the top. The date range is shown right under them.",
          "Estimated net profit (or net loss when negative) = total income minus your vehicle deduction and other work expenses. Tap How is this calculated? under the figure for the details.",
          "\u201CWhich method is better?\u201D shows your logbook deduction vs cents-per-km so you claim the bigger one.",
          "Your ATO Logbook lives here too — tap it to review the trips behind your business-use %.",
          "If you're GST-registered, the BAS/GST card gives you G1, 1A, 1B and Net GST to copy onto your BAS.",
          "\u201CSet aside for taxes\u201D estimates income tax (incl. Medicare levy) plus any GST to remit.",
          "Tap Accountant pack (PDF) under the Estimated net profit card to send every line to your tax agent; Reports \u203A Driving \u203A Motor vehicle report exports your mileage log.",
          "Accountant pack: tap \u201CAccountant pack (PDF)\u201D under the Estimated net profit card on Reports \u203A Overview, pick this or last financial year or BAS quarter, and send one PDF with your summary, BAS, estimated tax, logbook and every entry.",
        ],
      };

  const sections: Sect[] = [
    {
      icon: "rocket",
      title: "Welcome to Drivers Gig Tax",
      lines: [
        "Drivers Gig Tax turns your driving into the income, mileage and tax figures you actually need to lodge.",
        "Built for taxi, rideshare and courier drivers (Uber, DoorDash, Uber Eats, Menulog, Amazon Flex, or your own taxi or courier company).",
        "Everything you log is saved securely so your income, mileage and tax figures are always up to date.",
        "The bottom tabs are your main areas: Drive, Log, Reports and Profile. The app opens on Drive. Ask a tax question, the Accountant pack and Minimum guarantee sit under the Estimated net profit card on Reports \u203A Overview.",
        "Tip: drop-down lists open right under the field you tap, and short pick-lists show as radio buttons.",
      ],
    },
    {
      icon: "flag",
      title: "Getting set up",
      lines: [
        "On first launch, choose your country and state/territory — this sets your tax rules and currency.",
        "Pick your work type (taxi / rideshare, courier / delivery, or both). Only the platforms that match are shown next.",
        "Add every company you drive or deliver for — pick from the quick-add list or type any name, such as your own taxi or courier company.",
        "Say how you work with each one: through the app, or subcontracted to a company (and whether you invoice them with your ABN). Then add your vehicle details.",
        "Picked up a new platform later? Add it under Profile \u2192 Work platforms.",
        "You can change any of this later in the Profile tab. It is grouped as Account (sign-in, subscription, backups), Driving, Tax, General and Account management.",
      ],
    },
    {
      icon: "wallet",
      title: "The Log tab",
      lines: [
        "The Log tab answers one question: how much of what you earn is really yours?",
        "Use the Period drop-down at the top to switch between Daily, Weekly, Quarterly and Financial Year — every card updates. The Reports tab has its own Period drop-down with more choices.",
        "YOUR REAL EARNINGS (top of the screen): your take-home after expenses and estimated tax, with Earnings, Expenses and Estimated tax shown as three rows and your Keep Rate — how many cents you keep from every dollar.",
        "PUT ASIDE FOR TAX: under the Earnings, Expenses and Estimated tax rows, a purple card gives an estimate of how much to set aside for the period you picked. The amount is labelled as an estimate (\u201CEstimated to put aside\u201D). GST-registered Australian drivers see it as tax & BAS with a line splitting income tax from the GST to remit on your BAS. Move it to a savings account so there is no bill shock.",
        "TAX POSITION: tap the purple card for a short note on how the estimate is worked out (the percentage is the amount divided by your earnings before expenses), then tap See your full tax position to see whether you're ahead or behind on tax for the year (income tax and GST shown separately), then tap \u201CUpdate tax set aside\u201D to log what you've put away.",
        "Driving insights (Reports \u203A Driving \u203A Driving insights): your best days and times to drive, best and toughest shift, platforms and a weekly recap.",
      ],
    },
    {
      icon: "add-circle",
      title: "Logging income & expenses",
      lines: [
        "On the Log tab, the Scan receipt, Add income and Add expense buttons sit right under the set-aside card. Tap Add income or Add expense to log an entry.",
        "Tag each expense with a category (fuel, tolls, vehicle, phone, other) and the vehicle it belongs to.",
        "Tap Scan receipt (above Add income / Add expense) and Drivers Gig Tax reads the amount and supplier for you.",
        ...(isUS ? [] : ["Delivery jobs (Australian food delivery): log each job under your earnings on the Log tab so Drivers Gig Tax can check the legal minimum pay — see \u201CDelivery jobs & minimum guarantee\u201D below."]),
        "Export CSV: Profile \u203A Backups \u203A Export CSV sends your income, expenses and trips for this or last financial year (or BAS quarter) as a spreadsheet you can open in Excel or Google Sheets.",
        "Import from file: Profile \u203A Backups \u203A Import from file brings in income, expenses or trips from a CSV (another app, a spreadsheet saved as CSV, or your own export). Pick what the file holds, choose it, check the preview and tap Import. Entries already in Drivers Gig Tax are skipped.",
        "To delete a scanned receipt photo, open the expense, tap \u201CRemove photo\u201D under the image, then Save — the expense stays, the photo goes.",
        ...(isUS ? [] : ["Rideshare (passengers): enter the FULL passenger fare before the platform's commission — GST is worked out on the whole fare. Log the platform's commission separately as an expense so you still claim it (and its GST credit)."]),
        "Tap the History header to expand your entries for the selected period; tap any entry to edit or delete it. Almost every delete has an Undo button for a few seconds.",
      ],
    },
    ...(isUS ? [] : [{
      icon: "bicycle",
      title: "Delivery jobs & minimum guarantee",
      lines: [
        "Who it's for: Australian food delivery drivers. Since 17 Aug 2026 a Fair Work Commission order sets a minimum pay per engaged hour (A$32 car, A$31.50 motorbike, A$31.30 bicycle). Engaged time runs from accepting a job to finishing it. Rideshare is not covered.",
        "Where: on the Log tab, the Delivery jobs card sits under your earnings. It shows when your Service type in Profile includes delivery and you have a food delivery app (such as Uber Eats or DoorDash) in your platforms.",
        "Adding jobs: set the Date and Food app for new jobs (they stay set until you change them), then tap Add Job and enter the date, start time, how long it took and what you earned. Tips are not counted. Add Promo records quest or promotion money separately.",
        "Scanning: tap Take photo and photograph the earnings list on another phone or tablet — Uber blocks screenshots. Drivers Gig Tax reads each complete job; cut-off rows are skipped and jobs already saved are not added twice. You can also tap Speak a Job and say the date, start time, duration and amount.",
        "Check before saving: rows missing anything show amber — fill them in, then tap Save jobs. Tick saved jobs and tap Verify once you've checked them against the app, or Delete to remove them.",
        "Finding jobs: pick the Earnings period (21-day cycles from 17 Aug 2026) and Week, then narrow by App, Type, Verified, From/To dates or Search (amount, time or quest).",
        "Minimum guarantee: open Reports \u203A Overview \u203A Minimum guarantee. Each week and the full cycle show Jobs, Earnings (incl. promotions), Engaged time and Effective rate. Overlapping orders only count once. If your rate is below the minimum it shows the Top-up owed; otherwise Minimum met.",
        "Claiming a top-up: tap Export spreadsheet for platform support and send it to the platform. If your daily food app income doesn't match the jobs entered, a Check your food app income warning appears.",
        "Only Uber Eats jobs count toward the guarantee for now. Figures are estimates from what you enter.",
      ],
    }]),
    {
      icon: "navigate",
      title: "Tracking your mileage",
      lines: [
        "On the Drive tab, tap Start live GPS drive to record a drive and End drive when you finish, or add a trip by hand. Tracking is manual start and stop. Then tag each trip Business or Private.",
        "Only your active vehicles show on Drive, in a Current vehicle row at the top. With one car, tap Change to manage vehicles in Profile; with several you pick by registration.",
        "While not tracking, Today / Week / Month tiles show Business, Private and Business use % (same size, unit underneath). While a drive is running, the card shows This drive, the start time and elapsed time; if GPS has no signal it says the distance is incomplete and offers a Having trouble getting a signal? help link, plus (Australia) an estimate of the tax deduction earned at 91c per km.",
        "Your business-use % is calculated from your tagged trips — a real logbook, not a guess.",
        "Tap the History header to expand your recorded trips; the Day odometer check (a closed row — tap to open) flags GPS-vs-odometer gaps.",
        "Your full logbook summary and the \u201Cwhich method is better\u201D comparison appear in the Reports tab.",
      ],
    },
    {
      icon: "speedometer" as any,
      title: "GPS distance vs your odometer",
      lines: [
        "It is completely normal for the app's GPS distance to differ slightly from your car's odometer — usually by around 1-3%. This does NOT mean either one is broken or wrong.",
        "Example: if the app shows 43.0 km and your odometer shows 42.5 km, that is a ~0.5 km (about 1.1%) difference — well within normal tolerance and considered an accurate match.",
        "Why GPS can read a little higher: GPS measures your route by joining thousands of location points. Tiny GPS 'jitter' — common at low speed, traffic lights, tall buildings or car parks — can add small zig-zags that nudge the total up.",
        "Why GPS can sometimes read a little lower: on sharp bends or in tunnels/underground, GPS may join points in slightly straighter lines or briefly lose signal, trimming a little distance.",
        "Your odometer is not the 'true' number either: car odometers are deliberately calibrated to read about 1-2% HIGH (they are designed to never under-read), and tyre wear, tyre pressure and tyre size all change the reading.",
        "Bottom line: a difference of up to a few percent between GPS and odometer is expected and acceptable. Both figures are 'accurate' within normal tolerance.",
        "For your logbook: either figure is fine to use. The app's odometer check on the Drive tab flags any GPS-vs-odometer gap so you can spot something unusual. If you prefer your logbook to match the odometer exactly, just edit the trip's distance to your odometer reading.",
        "Tip: the tracker only counts real movement (over ~4 metres between points) and samples often so the path hugs the road — keeping GPS as close to your odometer as possible.",
        "Make it match exactly (GPS calibration): each car has a GPS Calibration % in Profile \u203A Vehicles. If a drive doesn't match your dash, set it there (e.g. tracked 32.4 km but odometer 33 → 102%).",
        "Easiest way to calibrate: after ending a GPS drive, type what your odometer showed for that drive in the \u201COn your odometer?\u201D box before tagging Business/Private — Drivers Gig Tax logs the exact distance AND auto-sets that car's calibration % for next time. No maths needed.",
      ],
    },
    ...(isUS ? [] : [{
      icon: "map" as any,
      title: "Recording work kilometres (ATO)",
      lines: [
        "New to the logbook method? This is the ATO-recommended way to keep track — record work km by work SESSION, not just per paid job.",
        "A work session starts when you go online in your rideshare/delivery app and are genuinely available to accept jobs, and ends when you go offline or stop working.",
        "Claim as BUSINESS: driving to a pickup after accepting a job; pickup to drop-off; from one completed job to the next pickup; repositioning while online and waiting; and any driving while online and genuinely available for work.",
        "Mark as PRIVATE: driving before you go online; driving home after going offline; personal errands, meal breaks or stops during a shift; and school runs, shopping or other non-work travel.",
        "Home to first job: if you leave home BEFORE going online, that trip is usually private. If you go online from home and are genuinely available, driving after going online may be work-related.",
        "Waiting between jobs: waiting itself creates no km, but if you're still online and drive to a busier area to improve your chance of a job, that repositioning may be work-related.",
        "Best practice each session: note start date & time, start odometer, that you were online, jobs completed, any repositioning/waiting travel while online, end odometer, and any private trips taken during the shift.",
        "The aim is to clearly separate business km from private km — this builds a stronger logbook and supports the business-use % used for your deductions.",
        "Source: based on ATO guidance — Logbook method; Trips you can and can't claim; Motor vehicle expenses; Income & deductions for ride-sourcing; Sharing economy records. Always check the latest ATO guidance or speak with a registered tax agent for personal advice.",
      ],
    }]),
    {
      icon: "car-sport",
      title: "Managing your vehicles",
      lines: [
        "Add and edit all your cars in Profile \u203A Vehicles.",
        "Each car keeps its own trips, expenses, logbook and deduction.",
        "Vehicles are identified by their registration number when you pick which car you're driving.",
        "Each car has its own GPS Calibration % so tracked distance matches that car's odometer (100% = no change).",
        "Tap \u201CSet active\u201D to choose the car you're currently driving — new trips are assigned to it. Sold cars marked as disposed no longer show on Drive.",
      ],
    },
    taxSection,
    {
      icon: "sparkles",
      title: "Ask a tax question (AI tax help)",
      lines: [
        `Open Reports \u203A Overview and tap \u201CAsk a tax question\u201D. It answers your tax questions using only official ${isUS ? "IRS" : "ATO"} guidance — no web search, no guessing.`,
        "Great for \u201Ccan I claim this?\u201D questions about cars, phone, tolls, fees and more.",
        "If something isn't in its verified sources, it tells you and points you to a registered tax agent.",
        "Answers are general guidance, not personal tax advice.",
      ],
    },
    {
      icon: "shield-checkmark",
      title: "Tax setup",
      lines: [
        isUS ? "Profile \u203A Tax reminders: get a notification 7 days before and on the day estimated tax (1040-ES) and your tax return are due." : "Profile \u203A BAS reminders (Tax reminders if you are not GST-registered): get a notification 7 days before and on the day your BAS (if GST-registered) and tax return are due.",
        "Open Profile \u203A Tax setup to add your legal name and registration details. Business use (this FY) also shows in the Tax settings card.",
        "Profile \u203A Service type sets whether you drive passengers, deliver, or both. Profile \u203A GPS and battery (Android) helps tracking keep running in the background.",
        isUS
          ? "Set your Tax ID (EIN/SSN) on file and estimated-tax frequency (Form 1040-ES) to keep your Schedule C accurate."
          : "Mark whether you're GST-registered so your BAS/GST summary shows correctly. Passenger drivers must register from their first dollar; delivery-only above $75,000 turnover.",
      ],
    },
    {
      icon: "star",
      title: "Subscription",
      lines: [
        "Drivers Gig Tax comes with a 14-day free trial — you won't be charged until it ends, then A$9.99/month or A$99/year (US$7.99 / US$79 in the US). Cancel anytime.",
        "Manage or start your subscription in Profile \u203A Subscription.",
        "Purchases are handled securely through the App Store or Google Play.",
      ],
    },
    {
      icon: "bulb",
      title: "Tips for a bullet-proof logbook",
      lines: [
        "Tag every trip Business or Personal on the day — it's quick and keeps your % accurate.",
        "Keep 12 continuous weeks of trips for a valid ATO logbook (AU); keep a mileage log all year (US). See it any time in Reports \u203A Driving \u203A ATO logbook (IRS mileage log in the US).",
        "Snap receipts as you go so nothing is missed at tax time.",
        "Enter odometer readings at the start and end of the tax year.",
      ],
    },
    {
      icon: "cloud-done",
      title: "Backups, account & your data",
      lines: [
        "Everything you log is saved securely and stays put even if the app is closed or your phone kills it in the background — your day's records won't disappear.",
        "Reports has a Reports drop-down at the top: Overview, Income, Expenses, Tax and Driving. Cards open when tapped, and the Period and Provider lists open under the field.",
        "Back up to your own Google Drive from Profile \u203A Backups — your receipt images and a CSV are copied to your Drive, with a daily auto-backup when you open the app.",
        "Delete account: Profile \u203A scroll to the bottom \u203A Delete account. This permanently erases your profile, trips, income, expenses and vehicles and returns you to a fresh start. This can't be undone.",
      ],
    },
    {
      icon: "information-circle",
      title: "Important",
      lines: [
        "Drivers Gig Tax gives estimates to help you plan — it is not tax advice.",
        "Your final figures depend on your actual records and your country's tax rules.",
        "Always confirm with a registered tax professional before you lodge.",
      ],
    },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.bg }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 }}>
          <IconButton icon="close" testID="manual-close" onPress={() => router.back()} />
          <AppText variant="h2">User Guide</AppText>
          <View style={{ width: 34 }} />
        </View>
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        <AppText variant="body" color={colors.dim} style={{ marginBottom: 16, lineHeight: 21 }}>
          A quick operating manual for drivers. Tap any section to expand it.
        </AppText>
        {sections.map((s, i) => (
          <Accordion key={i} sect={s} open={openIdx === i} onToggle={() => setOpenIdx(openIdx === i ? -1 : i)} />
        ))}
      </ScrollView>
    </View>
  );
}
