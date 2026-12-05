import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import * as Localization from "expo-localization";
import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Translated app strings.
 *
 * The audit found that choosing Hindi in Preferences changed nothing on
 * screen. The owner's language is stored on the server and chosen here; this
 * module is the only place a visible string should come from.
 */

export type Lang = "en" | "hi";

type Dict = Record<string, string>;

const en: Dict = {
  // shell
  "tab.home": "Home",
  "tab.service": "Service",
  "tab.chat": "Chat",
  "tab.loyalty": "Rewards",
  "tab.preferences": "Settings",
  "common.loading": "Loading",
  "common.retry": "Try again",
  "common.cancel": "Cancel",
  "common.close": "Close",
  "common.save": "Save",
  "common.book": "Book",
  "common.seeAll": "See all",
  "common.why": "Why am I seeing this?",
  "common.waking": "Starting the server…",
  "common.wakingBody": "The demo server sleeps when idle. This takes up to a minute the first time.",
  "common.offline": "No connection",
  "common.none": "Nothing here yet",

  // home
  "home.greeting": "Hello",
  "home.nextService": "Next service",
  "home.dueBetween": "Due between {from} and {to}",
  "home.orAtKm": "or at {km} km",
  "home.whicheverFirst": "whichever comes first",
  "home.healthCard": "Your week",
  "home.healthHidden": "Driving insights are off, so there is nothing to show here.",
  "home.recall": "Safety recall",
  "home.inWorkshop": "Your car is in the workshop",
  "home.complaintOpen": "We are working on your complaint",

  // service
  "service.book": "Book a service",
  "service.slots": "Pick a time",
  "service.leaveBy": "Leave by {time}",
  "service.openMaps": "Open in Google Maps",
  "service.move": "Move",
  "service.cancel": "Cancel booking",
  "service.benefits": "Your tier gets",
  "service.fitting": "Being fitted",
  "service.duplicate": "You already have a visit booked around then.",

  // offers
  "offers.title": "For your car",
  "offers.held": "Nothing right now",
  "offers.accept": "Add to my next visit",
  "offers.decline": "Not for me",

  // chat
  "chat.placeholder": "Ask about your vehicle…",
  "chat.person": "Talk to a person",
  "chat.advisorJoining": "An advisor is joining",
  "chat.advisorHere": "An advisor is with you",

  // privacy
  "privacy.title": "Privacy",
  "privacy.deleteData": "Delete my data",
  "privacy.messageCount": "Messages this month",
  "privacy.quietHours": "Quiet hours",
  "privacy.address": "Address",
  "privacy.topics": "What you want to hear about",
  "privacy.insights": "Driving insights",
  "privacy.insightsBody": "Off by default. Drives are summarised on your phone; the route never leaves it.",
};

const hi: Dict = {
  "tab.home": "होम",
  "tab.service": "सर्विस",
  "tab.chat": "चैट",
  "tab.loyalty": "रिवॉर्ड",
  "tab.preferences": "सेटिंग",
  "common.loading": "लोड हो रहा है",
  "common.retry": "फिर से कोशिश करें",
  "common.cancel": "रद्द करें",
  "common.close": "बंद करें",
  "common.save": "सेव करें",
  "common.book": "बुक करें",
  "common.seeAll": "सभी देखें",
  "common.why": "यह मुझे क्यों दिख रहा है?",
  "common.waking": "सर्वर शुरू हो रहा है…",
  "common.wakingBody": "डेमो सर्वर खाली रहने पर सो जाता है। पहली बार एक मिनट तक लग सकता है।",
  "common.offline": "कनेक्शन नहीं है",
  "common.none": "यहाँ अभी कुछ नहीं",

  "home.greeting": "नमस्ते",
  "home.nextService": "अगली सर्विस",
  "home.dueBetween": "{from} से {to} के बीच",
  "home.orAtKm": "या {km} किमी पर",
  "home.whicheverFirst": "जो पहले आए",
  "home.healthCard": "आपका हफ़्ता",
  "home.healthHidden": "ड्राइविंग इनसाइट्स बंद हैं, इसलिए यहाँ कुछ नहीं।",
  "home.recall": "सुरक्षा रिकॉल",
  "home.inWorkshop": "आपकी गाड़ी वर्कशॉप में है",
  "home.complaintOpen": "हम आपकी शिकायत पर काम कर रहे हैं",

  "service.book": "सर्विस बुक करें",
  "service.slots": "समय चुनें",
  "service.leaveBy": "{time} तक निकलें",
  "service.openMaps": "गूगल मैप्स में खोलें",
  "service.move": "समय बदलें",
  "service.cancel": "बुकिंग रद्द करें",
  "service.benefits": "आपके टियर को मिलता है",
  "service.fitting": "लगाया जाएगा",
  "service.duplicate": "उस समय के आसपास आपकी बुकिंग पहले से है।",

  "offers.title": "आपकी गाड़ी के लिए",
  "offers.held": "अभी कुछ नहीं",
  "offers.accept": "अगली विज़िट में जोड़ें",
  "offers.decline": "मेरे लिए नहीं",

  "chat.placeholder": "अपनी गाड़ी के बारे में पूछें…",
  "chat.person": "किसी व्यक्ति से बात करें",
  "chat.advisorJoining": "ऐडवाइज़र आ रहे हैं",
  "chat.advisorHere": "ऐडवाइज़र आपके साथ हैं",

  "privacy.title": "गोपनीयता",
  "privacy.deleteData": "मेरा डेटा हटाएँ",
  "privacy.messageCount": "इस महीने के मैसेज",
  "privacy.quietHours": "शांत घंटे",
  "privacy.address": "पता",
  "privacy.topics": "आप किस बारे में सुनना चाहते हैं",
  "privacy.insights": "ड्राइविंग इनसाइट्स",
  "privacy.insightsBody": "डिफ़ॉल्ट रूप से बंद। ड्राइव का सारांश फ़ोन पर बनता है; रूट कभी बाहर नहीं जाता।",
};

const DICTS: Record<Lang, Dict> = { en, hi };
const STORAGE_KEY = "orkion_lang";

function deviceLang(): Lang {
  try {
    const code = Localization.getLocales()[0]?.languageCode;
    return code === "hi" ? "hi" : "en";
  } catch {
    return "en";
  }
}

/** Look a string up, filling {placeholders}. Falls back to English, then the key. */
export function translate(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  const raw = DICTS[lang]?.[key] ?? en[key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? `{${name}}`));
}

interface I18nValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nValue>({
  lang: "en",
  setLang: () => {},
  t: (k) => en[k] ?? k,
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(deviceLang());

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (saved === "en" || saved === "hi") setLangState(saved);
      })
      .catch(() => {});
  }, []);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    AsyncStorage.setItem(STORAGE_KEY, l).catch(() => {});
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang]
  );

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

/** For modules outside React that still need a string. */
export const t = (key: string, vars?: Record<string, string | number>) =>
  translate(deviceLang(), key, vars);
