import type { Intent, Slots } from "./boliswitch";

export type CorpusTag = "clean_mixed" | "spelling_drift" | "heavy_mix" | "english_control" | "ood";

export interface CorpusItem {
  id: number;
  text: string;
  intent: Intent;
  slots: Slots;
  tags: CorpusTag[];
}

/**
 * 60 evaluation utterances: 10 per active intent + 10 out-of-domain.
 * "heavy_mix" marks utterances written to be heavily code-mixed; the benchmark
 * ALSO derives the heavy code-mix subset from the measured CMI (>= 30%).
 */
export const CORPUS: CorpusItem[] = [
  // ---------------- schedule_meeting ----------------
  { id: 1, text: "Kal 5 baje Ahmed ke sath meeting set karo", intent: "schedule_meeting", slots: { time: "kal 5 baje", person: "ahmed" }, tags: ["clean_mixed"] },
  { id: 2, text: "kl 6 bjay Sara k sath meeting rakh do", intent: "schedule_meeting", slots: { time: "kal 6 baje", person: "sara" }, tags: ["spelling_drift"] },
  { id: 3, text: "Schedule a meeting with Ali tomorrow at 3 pm", intent: "schedule_meeting", slots: { time: "kal 3pm", person: "ali" }, tags: ["english_control"] },
  { id: 4, text: "Aaj sham Usman ke sath call schedule kar do", intent: "schedule_meeting", slots: { time: "aaj sham", person: "usman" }, tags: ["clean_mixed"] },
  { id: 5, text: "subha 9 bje Bilal k sath meeting fix krdo", intent: "schedule_meeting", slots: { time: "subah 9 baje", person: "bilal" }, tags: ["spelling_drift"] },
  { id: 6, text: "Mujhe kal subah team ke sath meeting chahiye, please schedule kar do", intent: "schedule_meeting", slots: { time: "kal subah", person: "team" }, tags: ["heavy_mix"] },
  { id: 7, text: "Book a call with Hamza on Friday at 11 am", intent: "schedule_meeting", slots: { time: "11am", person: "hamza" }, tags: ["english_control"] },
  { id: 8, text: "Parson dopahar Ayesha ke sath meeting rakho", intent: "schedule_meeting", slots: { time: "parson dopahar", person: "ayesha" }, tags: ["clean_mixed"] },
  { id: 9, text: "aj shaam 7 bjay Zain k sath call set kr do", intent: "schedule_meeting", slots: { time: "aaj sham 7 baje", person: "zain" }, tags: ["spelling_drift"] },
  { id: 10, text: "Kal raat 10 baje client ke sath meeting schedule karo please", intent: "schedule_meeting", slots: { time: "kal raat 10 baje", person: "client" }, tags: ["heavy_mix"] },

  // ---------------- devops_ticket ----------------
  { id: 11, text: "Ticket TKT-204 close kar do", intent: "devops_ticket", slots: { id: "tkt-204", action: "close" }, tags: ["clean_mixed"] },
  { id: 12, text: "tkt-318 ka status btao", intent: "devops_ticket", slots: { id: "tkt-318", action: "status" }, tags: ["spelling_drift"] },
  { id: 13, text: "Close ticket TKT-101", intent: "devops_ticket", slots: { id: "tkt-101", action: "close" }, tags: ["english_control"] },
  { id: 14, text: "Production bug ke liye naya ticket banao", intent: "devops_ticket", slots: { action: "create" }, tags: ["clean_mixed"] },
  { id: 15, text: "BUG-77 ko Ali ko assign krdo", intent: "devops_ticket", slots: { id: "bug-77", action: "assign" }, tags: ["spelling_drift"] },
  { id: 16, text: "Server down hai, urgent ticket open karo aur team ko batao", intent: "devops_ticket", slots: { action: "create" }, tags: ["heavy_mix"] },
  { id: 17, text: "What is the status of ticket TKT-450?", intent: "devops_ticket", slots: { id: "tkt-450", action: "status" }, tags: ["english_control"] },
  { id: 18, text: "INC-902 resolve kar do, issue fix ho gaya hai", intent: "devops_ticket", slots: { id: "inc-902", action: "close" }, tags: ["heavy_mix"] },
  { id: 19, text: "ticket 512 bnd kr do", intent: "devops_ticket", slots: { id: "512", action: "close" }, tags: ["spelling_drift"] },
  { id: 20, text: "Deploy wala ticket TKT-620 close karo", intent: "devops_ticket", slots: { id: "tkt-620", action: "close" }, tags: ["clean_mixed"] },

  // ---------------- invoice_status ----------------
  { id: 21, text: "Invoice INV-1042 ka status batao", intent: "invoice_status", slots: { id: "inv-1042" }, tags: ["clean_mixed"] },
  { id: 22, text: "inv 2201 ka status btao", intent: "invoice_status", slots: { id: "inv-2201" }, tags: ["spelling_drift"] },
  { id: 23, text: "What is the status of invoice INV-3300?", intent: "invoice_status", slots: { id: "inv-3300" }, tags: ["english_control"] },
  { id: 24, text: "Ahmed ke sath wala bill paid hua ya nahi?", intent: "invoice_status", slots: { person: "ahmed" }, tags: ["clean_mixed"] },
  { id: 25, text: "INV-778 payment pending hy kya", intent: "invoice_status", slots: { id: "inv-778" }, tags: ["spelling_drift"] },
  { id: 26, text: "Mera pichla invoice kitna tha aur payment receive hui ya pending hai", intent: "invoice_status", slots: {}, tags: ["heavy_mix"] },
  { id: 27, text: "Check if invoice 904 is paid", intent: "invoice_status", slots: { id: "904" }, tags: ["english_control"] },
  { id: 28, text: "Sara ki invoice INV-1500 ka payment status dikhao", intent: "invoice_status", slots: { id: "inv-1500", person: "sara" }, tags: ["heavy_mix"] },
  { id: 29, text: "pichle mahine ki invoice ka status btado", intent: "invoice_status", slots: {}, tags: ["spelling_drift"] },
  { id: 30, text: "Client ka bill INV-88 overdue hai kya, batao", intent: "invoice_status", slots: { id: "inv-88" }, tags: ["clean_mixed"] },

  // ---------------- smart_home ----------------
  { id: 31, text: "Kamre ki light band kar do", intent: "smart_home", slots: { device: "light", action: "off" }, tags: ["clean_mixed"] },
  { id: 32, text: "pankha chla do", intent: "smart_home", slots: { device: "fan", action: "on" }, tags: ["spelling_drift"] },
  { id: 33, text: "Turn off the bedroom light", intent: "smart_home", slots: { device: "light", action: "off" }, tags: ["english_control"] },
  { id: 34, text: "AC on karo aur temperature 24 degrees rakho", intent: "smart_home", slots: { device: "ac", action: "on", value: "24" }, tags: ["heavy_mix"] },
  { id: 35, text: "btti bnd krdo", intent: "smart_home", slots: { device: "light", action: "off" }, tags: ["spelling_drift"] },
  { id: 36, text: "Fan ki speed 3 par lagao", intent: "smart_home", slots: { device: "fan", action: "on", value: "3" }, tags: ["clean_mixed"] },
  { id: 37, text: "Switch on the fan", intent: "smart_home", slots: { device: "fan", action: "on" }, tags: ["english_control"] },
  { id: 38, text: "Geyser band karo, subah 6 baje chala dena", intent: "smart_home", slots: { device: "geyser", action: "off" }, tags: ["clean_mixed"] },
  { id: 39, text: "living room ki lights chalao", intent: "smart_home", slots: { device: "light", action: "on" }, tags: ["heavy_mix"] },
  { id: 40, text: "TV bnd kr do aur heater lga do", intent: "smart_home", slots: { device: "tv", action: "off" }, tags: ["spelling_drift"] },

  // ---------------- flight_status ----------------
  { id: 41, text: "Flight PK-301 ka status batao", intent: "flight_status", slots: { flight: "PK-301" }, tags: ["clean_mixed"] },
  { id: 42, text: "pk 305 delayed hy kya btado", intent: "flight_status", slots: { flight: "PK-305" }, tags: ["spelling_drift"] },
  { id: 43, text: "What is the status of flight PK-214?", intent: "flight_status", slots: { flight: "PK-214" }, tags: ["english_control"] },
  { id: 44, text: "Kal subah wali flight ER-502 kab land karegi?", intent: "flight_status", slots: { flight: "ER-502", time: "kal subah" }, tags: ["clean_mixed"] },
  { id: 45, text: "PA-210 ki flight ka status dkhao", intent: "flight_status", slots: { flight: "PA-210" }, tags: ["spelling_drift"] },
  { id: 46, text: "Meri flight EK-612 Dubai se kitne baje depart karegi, status batao", intent: "flight_status", slots: { flight: "EK-612" }, tags: ["heavy_mix"] },
  { id: 47, text: "Is flight QR-610 on time?", intent: "flight_status", slots: { flight: "QR-610" }, tags: ["english_control"] },
  { id: 48, text: "Aaj raat ki Lahore flight PK-388 delayed hai ya on time", intent: "flight_status", slots: { flight: "PK-388", time: "aaj raat" }, tags: ["heavy_mix"] },
  { id: 49, text: "SV-729 land ho gayi hy?", intent: "flight_status", slots: { flight: "SV-729" }, tags: ["spelling_drift"] },
  { id: 50, text: "Flight FZ-332 ka arrival time dikhao", intent: "flight_status", slots: { flight: "FZ-332" }, tags: ["clean_mixed"] },

  // ---------------- out_of_domain ----------------
  { id: 51, text: "Aaj mausam kaisa hai?", intent: "out_of_domain", slots: {}, tags: ["ood"] },
  { id: 52, text: "Yaar kal cricket match bohat mast tha", intent: "out_of_domain", slots: {}, tags: ["ood"] },
  { id: 53, text: "Tell me a joke", intent: "out_of_domain", slots: {}, tags: ["ood", "english_control"] },
  { id: 54, text: "Mujhe ek acha sa gaana sunao", intent: "out_of_domain", slots: {}, tags: ["ood"] },
  { id: 55, text: "kl meeting mein kya hua tha, scene kya tha", intent: "out_of_domain", slots: {}, tags: ["ood", "spelling_drift"] },
  { id: 56, text: "Pizza order karna hai raat ko", intent: "out_of_domain", slots: {}, tags: ["ood"] },
  { id: 57, text: "What is the weather in Lahore today?", intent: "out_of_domain", slots: {}, tags: ["ood", "english_control"] },
  { id: 58, text: "us flight wala scene yaad hai? bohat mazay aaye", intent: "out_of_domain", slots: {}, tags: ["ood"] },
  { id: 59, text: "Meri light si tabiyat kharab hai aaj", intent: "out_of_domain", slots: {}, tags: ["ood"] },
  { id: 60, text: "Shukriya bhai, Allah hafiz", intent: "out_of_domain", slots: {}, tags: ["ood"] },
];

export const DEMO_COMMANDS: string[] = [
  "Kal 5 baje Ahmed ke sath meeting set karo",
  "kl 6 bjay Sara k sath meeting rakh do",
  "tkt-318 ka status btao",
  "INV-778 payment pending hy kya",
  "AC on karo aur temperature 24 degrees rakho",
  "pk 305 delayed hy kya btado",
];
