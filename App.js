import { useCallback, useEffect, useState } from "react";
import {
  AppState,
  BackHandler,
  FlatList,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import * as ImagePicker from "expo-image-picker";
import * as Notifications from "expo-notifications";
import { NavigationBar } from "expo-navigation-bar";
import Svg, { Circle, Path } from "react-native-svg";
import Blocker from "./modules/app-blocker";

const LOGO = require("./assets/meditation-illustration.png");
const RESET_NOTIFICATION_CHANNEL = "daily-focus-reminders";
const OPTIONS = [
  { label: "Block", min: 0, per: "day" },
  { label: "5 min/hour", min: 5, per: "hour" },
  { label: "10 min/hour", min: 10, per: "hour" },
  { label: "30 min/day", min: 30, per: "day" },
  { label: "60 min/day", min: 60, per: "day" },
  { label: "Custom", custom: true },
];
const TABS = [
  { name: "Home", icon: "🏠" },
  { name: "Limits", icon: "🛡️" },
  { name: "Settings", icon: "⚙️" },
];
const appIconCache = new Map();
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const COLORS = {
  light: {
    background: "#F4F5FB",
    card: "#FFFFFF",
    ink: "#252D61",
    muted: "#858BA2",
    primary: "#5146C8",
    soft: "#F0EEFF",
    border: "#ECEEF6",
    header: "#252D61",
    accent: "#EAE6FF",
    track: "#DAD6F5",
    success: "#318264",
    warning: "#A36B13",
    nav: "#FFFFFF",
  },
  dark: {
    background: "#111426",
    card: "#1C2035",
    ink: "#F3F1FF",
    muted: "#A2A7C0",
    primary: "#A99DFF",
    soft: "#302C4E",
    border: "#30354D",
    header: "#191C36",
    accent: "#302A4C",
    track: "#3D3A5A",
    success: "#69C29B",
    warning: "#E0B866",
    nav: "#1C2035",
  },
};

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

const parse = (value) => (typeof value === "string" ? JSON.parse(value) : value);
const formatTime = (hour, minute) =>
  `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
const getCalendarDayStart = (date) => {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return start;
};
const calendarDaysBetween = (start, end) => {
  const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.round((endUtc - startUtc) / 86_400_000);
};
const formatDate = (date) =>
  date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
const formatDateTime = (date) =>
  date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const getDateKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const formatLongDate = (date) =>
  date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
const parseTime = (value) => {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
  if (!match || Number(match[1]) > 23) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
};
const normalizeWord = (value) =>
  value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?/, "")
    .replace(/\/$/, "");
const formatMinutes = (minutes) => {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
};
const read = () => {
  const config = Blocker.getConfig();
  return {
    ...config,
    rules: parse(config.rules),
    words: parse(config.words),
    ruleLocks: parse(config.ruleLocks),
    wordLocks: parse(config.wordLocks),
    wordUntil: parse(config.wordUntil),
    on: Blocker.isEnabled(),
    admin: Blocker.isAdmin(),
    usage: Blocker.hasUsage(),
    overlay: Blocker.hasOverlay(),
    hasFocusPin: Blocker.hasFocusPin(),
    resetTime: formatTime(config.resetHour, config.resetMinute),
    scheduleStart: formatTime(config.focusStartHour, config.focusStartMinute),
    scheduleEnd: formatTime(config.focusEndHour, config.focusEndMinute),
  };
};

async function cancelFocusReminders() {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter(
        (item) => item.content.data?.focusReminder === true,
      )
      .map((item) =>
        Notifications.cancelScheduledNotificationAsync(item.identifier),
      ),
  );
}

async function scheduleFocusReminder(config) {
  await Notifications.setNotificationChannelAsync(
    RESET_NOTIFICATION_CHANNEL,
    {
      name: "Focus reminders",
    importance: 5,
    },
  );
  const current = await Notifications.getPermissionsAsync();
  const permission = current.granted
    ? current
    : await Notifications.requestPermissionsAsync();
  if (!permission.granted) return false;

  await cancelFocusReminders();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: "Your focus time is starting",
      body: `Your scheduled focus window begins at ${config.scheduleStart}.`,
      data: { focusReminder: true },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour: config.focusStartHour,
      minute: config.focusStartMinute,
      channelId: RESET_NOTIFICATION_CHANNEL,
    },
  });
  return true;
}

function Ring({
  value,
  total,
  size = 148,
  color,
  track,
  ink,
  muted,
  centerValue,
  centerCaption,
  centerValueSize,
}) {
  const stroke = size > 200 ? 14 : 11;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.min(1, Math.max(0, value / Math.max(1, total)));
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={track}
          strokeWidth={stroke}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={circumference * (1 - progress)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
        />
      </Svg>
      <View style={styles.ringCenter}>
        <Text style={[styles.ringPercent, centerValueSize && { fontSize: centerValueSize }, { color: ink }]}>
          {centerValue ?? `${Math.round(progress * 100)}%`}
        </Text>
        <Text style={[styles.ringCaption, { color: muted }]}>
          {centerCaption ?? "of daily goal"}
        </Text>
      </View>
    </View>
  );
}

function TrendGraph({ values, color, track, muted, selectedIndex, onSelect }) {
  const width = 320;
  const height = 132;
  const max = Math.max(1, ...values);
  const points = values.map((value, index) => {
    const x = 8 + (index * (width - 16)) / Math.max(1, values.length - 1);
    const y = height - 14 - (value / max) * (height - 32);
    return `${x},${y}`;
  });
  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point}`)
    .join(" ");
  const selectedPoint = points[selectedIndex]?.split(",");

  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
      {[0, 1, 2].map((line) => (
        <Path
          key={line}
          d={`M 0 ${18 + line * 42} H ${width}`}
          stroke={track}
          strokeWidth={1}
        />
      ))}
      {selectedPoint && (
        <Path
          d={`M ${selectedPoint[0]} 12 V ${height - 14}`}
          stroke={track}
          strokeWidth={1}
          strokeDasharray="3 4"
        />
      )}
      <Path
        d={path}
        stroke={color}
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {points.map((point, index) => {
        const [cx, cy] = point.split(",");
        return (
          <Circle
            key={index}
            cx={cx}
            cy={cy}
            r={index === selectedIndex ? 6 : 3.5}
            fill={index === selectedIndex ? "#FFB64D" : color}
            stroke={index === selectedIndex ? color : track}
            strokeWidth={2}
            onPress={() => onSelect(index)}
          />
        );
      })}
      <Path d={`M 0 ${height - 1} H ${width}`} stroke={muted} opacity={0.25} />
    </Svg>
  );
}

function Letter({ name, styles: s }) {
  return (
    <View style={s.letter}>
      <Text style={s.letterText}>{name?.slice(0, 1).toUpperCase() || "•"}</Text>
    </View>
  );
}

function AppIcon({ id, name, styles: s }) {
  const [icon, setIcon] = useState(() => appIconCache.get(id) || "");

  useEffect(() => {
    let active = true;
    if (appIconCache.has(id)) return undefined;
    Blocker.getAppIcon(id)
      .then((uri) => {
        appIconCache.set(id, uri);
        if (active) setIcon(uri);
      })
      .catch((error) => {
        console.error(`Could not load the app icon for ${name}.`, error);
        appIconCache.set(id, "");
        if (active) setIcon("");
      });
    return () => {
      active = false;
    };
  }, [id, name]);

  return (
    <View style={s.appIconContainer} accessibilityLabel={`${name} app icon`}>
      {icon ? (
        <Image source={{ uri: icon }} style={s.appIconImage} resizeMode="contain" />
      ) : (
        <Text style={s.appIconFallback}>▣</Text>
      )}
    </View>
  );
}

function UsageList({ list, styles: s, muted }) {
  const max = Math.max(1, ...list.map((app) => app.min));
  if (!list.length) {
    return <Text style={s.mutedText}>No usage data available yet.</Text>;
  }
  return list.map((app) => (
    <View key={app.id} style={s.usageRow}>
      <AppIcon id={app.id} name={app.name} styles={s} />
      <View style={s.usageCopy}>
        <Text style={s.bodyBold} numberOfLines={1}>{app.name}</Text>
        <View style={s.track}>
          <View
            style={[
              s.fill,
              { width: `${(app.min / max) * 100}%`, backgroundColor: muted },
            ]}
          />
        </View>
      </View>
      <Text style={s.mutedText}>{formatMinutes(app.min)}</Text>
    </View>
  ));
}

function App() {
  const [cfg, setCfg] = useState(read);
  const [apps, setApps] = useState([]);
  const [tab, setTab] = useState(() =>
    cfg.focusSessionStrict &&
    !cfg.focusSessionPaused &&
    cfg.focusSessionUntil > Date.now()
      ? "Session"
      : "Home",
  );
  const [subTab, setSubTab] = useState("Apps");
  const [word, setWord] = useState("");
  const [query, setQuery] = useState("");
  const [todayUsage, setTodayUsage] = useState([]);
  const [dailyUsage, setDailyUsage] = useState([]);
  const [dailyUsageRangeKey, setDailyUsageRangeKey] = useState("");
  const [dailyUsageErrorKey, setDailyUsageErrorKey] = useState("");
  const [rangeUsage, setRangeUsage] = useState([]);
  const [previousRangeUsage, setPreviousRangeUsage] = useState([]);
  const [compareUsageA, setCompareUsageA] = useState([]);
  const [compareUsageB, setCompareUsageB] = useState([]);
  const [insightsRange, setInsightsRange] = useState("week");
  const [selectedInsightDay, setSelectedInsightDay] = useState(() => {
    return getDateKey(getCalendarDayStart(new Date()));
  });
  const [customStartDate, setCustomStartDate] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() - 6);
    date.setHours(12, 0, 0, 0);
    return date;
  });
  const [customEndDate, setCustomEndDate] = useState(() => new Date());
  const [compareDateA, setCompareDateA] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() - 1);
    date.setHours(12, 0, 0, 0);
    return date;
  });
  const [compareDateB, setCompareDateB] = useState(() => new Date());
  const [datePickerTarget, setDatePickerTarget] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [statsRevision, setStatsRevision] = useState(0);
  const [dialog, setDialog] = useState(null);
  const [goalInput, setGoalInput] = useState(() => String(cfg.dailyGoalMinutes / 60));
  const [profileInput, setProfileInput] = useState(() => cfg.profileName);
  const [scheduleStartInput, setScheduleStartInput] = useState(() => cfg.scheduleStart);
  const [scheduleEndInput, setScheduleEndInput] = useState(() => cfg.scheduleEnd);
  const [resetInput, setResetInput] = useState(() => cfg.resetTime);
  const [messageInput, setMessageInput] = useState(() => cfg.text);
  const [shortsLimitInput, setShortsLimitInput] = useState(() =>
    String(cfg.shortsLimitMinutes),
  );
  const [braveShortsLimitInput, setBraveShortsLimitInput] = useState(() =>
    String(cfg.braveShortsLimit || ""),
  );
  const [youtubeScrollLimitInput, setYoutubeScrollLimitInput] = useState(() =>
    String(cfg.youtubeScrollLimit || ""),
  );
  const [instagramReelsLimitInput, setInstagramReelsLimitInput] = useState(() =>
    String(cfg.instagramReelsLimit || ""),
  );
  const [combinedScrollLimitInput, setCombinedScrollLimitInput] = useState(() =>
    String(cfg.combinedScrollLimit || ""),
  );
  const [scrollStats, setScrollStats] = useState(cfg.scrollStats || {
    braveShorts: 0,
    youtube: 0,
    instagramReels: 0,
    combined: 0,
  });
  const [scrollHistory, setScrollHistory] = useState([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [previewVisible, setPreviewVisible] = useState(false);
  const [customRule, setCustomRule] = useState(null);
  const [customRuleError, setCustomRuleError] = useState("");
  const [customAllowance, setCustomAllowance] = useState("10");
  const [customAllowanceUnit, setCustomAllowanceUnit] = useState("minutes");
  const [customPeriodMode, setCustomPeriodMode] = useState("interval");
  const [customIntervalHours, setCustomIntervalHours] = useState("2");
  const [customSessionMinutes, setCustomSessionMinutes] = useState("30");
  const [customRuleMode, setCustomRuleMode] = useState("limit");
  const [customRuleHasEndDate, setCustomRuleHasEndDate] = useState(false);
  const [customRuleUntil, setCustomRuleUntil] = useState(() => {
    const date = new Date(Date.now() + 60 * 60 * 1000);
    date.setSeconds(0, 0);
    return date;
  });
  const [focusPinInput, setFocusPinInput] = useState("");
  const [focusPinConfirm, setFocusPinConfirm] = useState("");
  const [exitPromptVisible, setExitPromptVisible] = useState(false);
  const [exitPassphrase, setExitPassphrase] = useState("");
  const [exitPassphraseError, setExitPassphraseError] = useState("");
  const timerReady = cfg.usage && cfg.overlay;
  const colors = cfg.theme === "dark" ? COLORS.dark : COLORS.light;
  const s = makeStyles(colors);
  const currentCycleStart = getCalendarDayStart(new Date(now));
  const customStartCycle = getCalendarDayStart(customStartDate);
  const customEndCycle = getCalendarDayStart(customEndDate);
  const customRangeDays = calendarDaysBetween(customStartCycle, customEndCycle) + 1;
  const customRangeValid = customRangeDays > 0 && customRangeDays <= 31;
  const insightDayCount = insightsRange === "week"
    ? 7
    : insightsRange === "month"
      ? 30
      : customRangeDays;
  const insightSelectionKey = [
    insightsRange,
    getDateKey(insightsRange === "custom" ? customStartCycle : currentCycleStart),
    insightsRange === "custom" ? getDateKey(customEndCycle) : "",
    cfg.resetHour,
    cfg.resetMinute,
  ].join(":");
  const visibleTodayUsage = cfg.usage ? todayUsage : [];
  const insightsDataVisible = insightsRange !== "custom" || customRangeValid;
  const visibleDailyUsage = !cfg.usage
    ? Array.from({ length: Math.max(0, insightDayCount) }, () => 0)
    : insightsDataVisible
      && dailyUsageRangeKey === insightSelectionKey
        ? dailyUsage
        : [];
  const dailyGraphLoading =
    cfg.usage &&
    tab === "Insights" &&
    customRangeValid &&
    dailyUsageRangeKey !== insightSelectionKey &&
    dailyUsageErrorKey !== insightSelectionKey;
  const dailyGraphFailed =
    cfg.usage &&
    tab === "Insights" &&
    dailyUsageErrorKey === insightSelectionKey;
  const visibleRangeUsage = cfg.usage && insightsDataVisible ? rangeUsage : [];
  const visiblePreviousRangeUsage =
    cfg.usage && insightsDataVisible ? previousRangeUsage : [];
  const visibleCompareUsageA = cfg.usage ? compareUsageA : [];
  const visibleCompareUsageB = cfg.usage ? compareUsageB : [];
  const todayMinutes = visibleTodayUsage.reduce((total, app) => total + app.min, 0);
  const goalMinutes = cfg.dailyGoalMinutes;
  const goalPercent = Math.min(100, Math.round((todayMinutes / goalMinutes) * 100));
  const periodTotal = visibleDailyUsage.reduce((total, value) => total + value, 0);
  const previousPeriodTotal = visiblePreviousRangeUsage.reduce((total, app) => total + app.min, 0);
  const compareTotalA = visibleCompareUsageA.reduce((total, app) => total + app.min, 0);
  const compareTotalB = visibleCompareUsageB.reduce((total, app) => total + app.min, 0);
  const periodChangePercent = previousPeriodTotal > 0
    ? Math.round(((periodTotal - previousPeriodTotal) / previousPeriodTotal) * 100)
    : null;
  const compareChangePercent = compareTotalA > 0
    ? Math.round(((compareTotalB - compareTotalA) / compareTotalA) * 100)
    : null;
  const maxDay = Math.max(1, ...visibleDailyUsage);
  const insightStart = insightsRange === "custom" && customRangeValid
    ? customStartCycle
    : new Date(currentCycleStart);
  if (insightsRange === "week") insightStart.setDate(insightStart.getDate() - 6);
  else if (insightsRange === "month") insightStart.setDate(insightStart.getDate() - 29);
  const previousRangeStart = new Date(insightStart);
  previousRangeStart.setDate(previousRangeStart.getDate() - insightDayCount);
  const insightEnd = new Date(insightStart);
  insightEnd.setDate(insightEnd.getDate() + insightDayCount);
  const insightDates = Array.from({ length: Math.max(0, insightDayCount) }, (_, index) => {
    const date = new Date(insightStart);
    date.setDate(date.getDate() + index);
    return date;
  });
  const insightLabels = insightDates.map((date) => {
    if (insightDates.length <= 7) return DAYS[date.getDay()];
    return String(date.getDate());
  });
  const trendLabels = insightDates.map((date, index) => {
    if (insightDates.length <= 7) return DAYS[date.getDay()];
    if (index === 0 || index === insightDates.length - 1 || index % 7 === 0) {
      return `${date.getMonth() + 1}/${date.getDate()}`;
    }
    return "";
  });
  const selectedDayIndexFromState = insightDates.findIndex(
    (date) => getDateKey(date) === selectedInsightDay,
  );
  const selectedDayIndex = selectedDayIndexFromState >= 0
    ? selectedDayIndexFromState
    : Math.max(0, insightDates.length - 1);
  const selectedInsightDate = insightDates[selectedDayIndex] || currentCycleStart;
  const selectedInsightMinutes = visibleDailyUsage[selectedDayIndex] || 0;
  const compareStartA = getCalendarDayStart(compareDateA);
  const compareStartB = getCalendarDayStart(compareDateB);
  const compareEndA = new Date(compareStartA);
  compareEndA.setDate(compareEndA.getDate() + 1);
  const compareEndB = new Date(compareStartB);
  compareEndB.setDate(compareEndB.getDate() + 1);
  const compareStartAMs = compareStartA.getTime();
  const compareEndAMs = compareEndA.getTime();
  const compareStartBMs = compareStartB.getTime();
  const compareEndBMs = compareEndB.getTime();
  const insightStartMs = insightStart.getTime();
  const insightEndMs = insightEnd.getTime();
  const previousRangeStartMs = previousRangeStart.getTime();
  const sessionRemaining = cfg.focusSessionPaused
    ? cfg.focusSessionRemainingSeconds
    : Math.max(0, Math.ceil((cfg.focusSessionUntil - now) / 1000));
  const sessionGoalMinutes = Math.max(
    1,
    Math.ceil((cfg.focusSessionDurationSeconds || sessionRemaining) / 60),
  );
  const sessionActive =
    cfg.focusSessionPaused ||
    (cfg.focusSessionUntil > 0 && cfg.focusSessionUntil > now);
  const refresh = () => {
    setNow(Date.now());
    const updated = read();
    setCfg(updated);
    setStatsRevision((revision) => revision + 1);
  };
  const showDialog = useCallback((title, message, buttons = []) => {
    setDialog({
      title,
      message,
      buttons: buttons.length ? buttons : [{ text: "OK" }],
    });
  }, []);
  const closeDialog = (button) => {
    setDialog(null);
    button?.onPress?.();
  };
  const hideSystemNavigation = () => {
    if (Platform.OS === "android") NavigationBar.setHidden(true);
  };
  const requestSessionExit = useCallback(() => {
    setExitPassphrase("");
    setExitPassphraseError("");
    setExitPromptVisible(true);
  }, []);

  useEffect(() => {
    let active = true;
    hideSystemNavigation();
    Blocker.getApps().then((items) => {
      if (active) setApps(items);
    });
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        hideSystemNavigation();
        refresh();
        const current = read();
        if (
          current.focusSessionUntil > Date.now() &&
          !current.focusSessionPaused &&
          current.focusSessionStrict
        ) {
          setTab("Session");
        }
      }
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!cfg.focusSessionUntil || cfg.focusSessionPaused) return undefined;
    const timer = setInterval(() => {
      const currentTime = Date.now();
      if (cfg.focusSessionUntil <= currentTime) {
        clearInterval(timer);
        Blocker.endFocusSession();
        setCfg(read());
        setNow(currentTime);
        setTab("Home");
        showDialog("Focus session complete", "Great work. Take a mindful break.");
        return;
      }
      setNow(currentTime);
    }, 1000);
    return () => clearInterval(timer);
  }, [cfg.focusSessionUntil, cfg.focusSessionPaused, showDialog]);

  useEffect(() => {
    if (!previewVisible || Platform.OS !== "android") return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setPreviewVisible(false);
      return true;
    });
    return () => subscription.remove();
  }, [previewVisible]);

  useEffect(() => {
    if (!customRule || Platform.OS !== "android") return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setCustomRule(null);
      setCustomRuleError("");
      return true;
    });
    return () => subscription.remove();
  }, [customRule]);

  useEffect(() => {
    if (!exitPromptVisible || Platform.OS !== "android") return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [exitPromptVisible]);

  useEffect(() => {
    if (tab !== "Session" || !sessionActive || exitPromptVisible || Platform.OS !== "android") {
      return undefined;
    }
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      requestSessionExit();
      return true;
    });
    return () => subscription.remove();
  }, [tab, sessionActive, exitPromptVisible, requestSessionExit]);

  useEffect(() => {
    let active = true;
    if (!cfg.scrollTrackingEnabled || (tab !== "Home" && tab !== "Insights")) return undefined;
    Blocker.getScrollStats()
      .then((stats) => {
        if (active) setScrollStats(stats);
      })
      .catch((error) => {
        console.error("Could not load scroll statistics.", error);
      });
    if (tab === "Insights" && insightsDataVisible) {
      Blocker.getScrollHistory(insightStartMs, insightDayCount)
        .then((history) => {
          if (active) setScrollHistory(history);
        })
        .catch((error) => {
          console.error("Could not load scroll history.", error);
        });
    }
    return () => {
      active = false;
    };
  }, [
    cfg.scrollTrackingEnabled,
    tab,
    statsRevision,
    insightStartMs,
    insightDayCount,
    insightsDataVisible,
  ]);

  useEffect(() => {
    let active = true;
    if (!cfg.usage || (tab !== "Home" && tab !== "Insights")) return undefined;
    if (tab === "Home") {
      Blocker.getUsage(0)
        .then((today) => {
          if (active) setTodayUsage(today);
        })
        .catch((error) => {
          console.error("Could not load today's usage statistics.", error);
          if (active) showDialog("Usage unavailable", "Could not load app usage statistics.");
        });
      return () => {
        active = false;
      };
    }
    if (!customRangeValid) return undefined;

    const dailyUsageRequest = insightsRange === "week"
      ? Blocker.getDaily()
      : Blocker.getDailyHistory(insightStartMs, insightDayCount);
    dailyUsageRequest
      .then((currentDays) => {
        if (!active) return;
        setDailyUsage(currentDays);
        setDailyUsageRangeKey(insightSelectionKey);
        setDailyUsageErrorKey("");
      })
      .catch((error) => {
        console.error("Could not load daily Insights history.", error);
        if (active) {
          setDailyUsageErrorKey(insightSelectionKey);
          showDialog("Usage unavailable", "Could not load the Insights graph.");
        }
      });

    Promise.all([
      Blocker.getUsageRange(previousRangeStartMs, insightStartMs),
      Blocker.getUsageRange(insightStartMs, insightEndMs),
    ])
      .then(([previousApps, currentApps]) => {
        if (!active) return;
        setPreviousRangeUsage(previousApps);
        setRangeUsage(currentApps);
      })
      .catch((error) => {
        console.error("Could not load app usage summaries.", error);
        if (active) showDialog("Usage unavailable", "Could not load app usage summaries.");
      });
    return () => {
      active = false;
    };
  }, [
    cfg.usage,
    cfg.resetHour,
    cfg.resetMinute,
    tab,
    statsRevision,
    insightsRange,
    customRangeValid,
    insightStartMs,
    insightEndMs,
    insightDayCount,
    previousRangeStartMs,
    insightSelectionKey,
    showDialog,
  ]);

  useEffect(() => {
    let active = true;
    if (!cfg.usage || tab !== "Insights") return undefined;
    Promise.all([
      Blocker.getUsageRange(compareStartAMs, compareEndAMs),
      Blocker.getUsageRange(compareStartBMs, compareEndBMs),
    ])
      .then(([dayAApps, dayBApps]) => {
        if (!active) return;
        setCompareUsageA(dayAApps);
        setCompareUsageB(dayBApps);
      })
      .catch((error) => {
        console.error("Could not load comparison usage data.", error);
        if (active) showDialog("Comparison unavailable", "Could not load usage for the selected days.");
      });
    return () => {
      active = false;
    };
  }, [
    cfg.usage,
    tab,
    statsRevision,
    compareStartAMs,
    compareEndAMs,
    compareStartBMs,
    compareEndBMs,
    showDialog,
  ]);

  const askTimerPermissions = () => {
    showDialog(
      "Permission required",
      'Enable both "Usage access" and "Display over other apps" to use app limits.',
      [
        { text: "Not now", style: "cancel" },
        {
          text: "Continue",
          onPress: () => {
            if (!cfg.usage) Blocker.openUsage();
            else if (!cfg.overlay) Blocker.openOverlay();
            else showDialog("Already enabled", "Both permissions are already on.");
          },
        },
      ],
    );
  };

  const confirm = (description, action, lockedUntil = cfg.resetTime) =>
    showDialog(
      "Are you sure?",
      `${description}\nYou won't be able to change this until ${lockedUntil}.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Confirm",
          onPress: () => {
            if (action() === false) {
              showDialog("Couldn't save change", "This item may already be locked.");
              return;
            }
            refresh();
          },
        },
      ],
    );

  const setRule = (item, option) => {
    if (!timerReady) return askTimerPermissions();
    if (option.custom) {
      setCustomAllowance("10");
      setCustomAllowanceUnit("minutes");
      setCustomIntervalHours("2");
      setCustomPeriodMode("interval");
      setCustomRuleMode("limit");
      setCustomRuleHasEndDate(false);
      const nextHour = new Date(now + 60 * 60 * 1000);
      nextHour.setSeconds(0, 0);
      setCustomRuleUntil(nextHour);
      setCustomRuleError("");
      setCustomRule({ ...item, isTerm: false });
      return;
    }
    confirm(`${item.name}: ${option.label}`, () =>
      Blocker.setRule(item.id, JSON.stringify({ min: option.min, per: option.per })),
    );
  };

  const saveCustomRule = () => {
    if (!customRule) return;
    if (customRuleMode === "until") {
      const until = customRuleUntil.getTime();
      if (until <= Date.now()) {
        setCustomRuleError("Choose a date and time in the future.");
        return;
      }
      const target = customRule;
      const untilText = formatDateTime(customRuleUntil);
      setCustomRule(null);
      setCustomRuleError("");
      if (target.isTerm) setWord("");
      confirm(
        `${target.isTerm ? `"${target.name}"` : target.name} will be blocked until ${untilText}.`,
        () => target.isTerm
          ? Blocker.addWord(target.id, until)
          : Blocker.setRule(
              target.id,
              JSON.stringify({ min: 0, per: "until", until }),
            ),
        untilText,
      );
      return;
    }
    const allowanceAmount = Number(customAllowance);
    const minutes = allowanceAmount * (customAllowanceUnit === "hours" ? 60 : 1);
    const hours = Number(customIntervalHours);
    if (
      !Number.isInteger(allowanceAmount) ||
      allowanceAmount < 1 ||
      minutes > 1440
    ) {
      setCustomRuleError("Enter an allowed time between 1 minute and 24 hours.");
      return;
    }
    if (customPeriodMode === "interval" && (!Number.isInteger(hours) || hours < 1 || hours > 23)) {
      setCustomRuleError("Choose a period between 1 and 23 hours, or select Daily.");
      return;
    }
    const intervalMinutes = customPeriodMode === "interval" ? hours * 60 : 1440;
    if (minutes > intervalMinutes) {
      setCustomRuleError("Allowed time cannot be longer than its period.");
      return;
    }
    const expiresAt = customRuleHasEndDate ? customRuleUntil.getTime() : 0;
    if (expiresAt && expiresAt <= Date.now()) {
      setCustomRuleError("Choose an end date and time in the future.");
      return;
    }
    const target = customRule;
    const period = customPeriodMode === "day"
      ? "day"
      : hours === 1
        ? "hour"
        : "interval";
    const detail = period === "day"
      ? `${formatMinutes(minutes)} per day`
      : `${formatMinutes(minutes)} every ${hours} ${hours === 1 ? "hour" : "hours"}`;
    const expiryText = expiresAt ? formatDateTime(customRuleUntil) : "";
    setCustomRule(null);
    setCustomRuleError("");
    confirm(
      `${target.name}: ${detail}${expiryText ? ` until ${expiryText}` : ""}`,
      () =>
      Blocker.setRule(
        target.id,
        JSON.stringify({
          min: minutes,
          per: period,
          intervalMinutes,
          ...(expiresAt ? { expiresAt } : {}),
        }),
      ),
      expiryText || cfg.resetTime,
    );
  };

  const addWord = () => {
    const normalized = normalizeWord(word);
    setWord("");
    if (normalized.length < 3 || Number(cfg.wordLocks[normalized]) > now) return;
    if (!cfg.on) {
      return showDialog(
        "Accessibility required",
        "Blocked words are checked in supported browsers when Accessibility is enabled.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Open settings", onPress: () => Blocker.openSettings() },
        ],
      );
    }
    confirm(`"${normalized}" will be blocked in supported browsers.`, () =>
      Blocker.addWord(normalized, 0),
    );
  };

  const addWordUntil = () => {
    const normalized = normalizeWord(word);
    if (normalized.length < 3) {
      return showDialog("Invalid term", "Enter at least 3 characters.");
    }
    if (cfg.words.includes(normalized) || Number(cfg.wordLocks[normalized]) > now) {
      return showDialog("Term unavailable", "This term is already blocked or locked.");
    }
    if (!cfg.on) {
      return showDialog(
        "Accessibility required",
        "Blocked words are checked in supported browsers when Accessibility is enabled.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Open settings", onPress: () => Blocker.openSettings() },
        ],
      );
    }
    const nextHour = new Date(now + 60 * 60 * 1000);
    nextHour.setSeconds(0, 0);
    setCustomRuleUntil(nextHour);
    setCustomRuleMode("until");
    setCustomRuleError("");
    setCustomRule({ id: normalized, name: normalized, isTerm: true });
  };

  const remove = (id) => {
    if (subTab === "Apps") Blocker.setRule(id, "");
    else Blocker.removeWord(id);
    refresh();
  };

  const pickImage = async () => {
    setPhotoBusy(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.7,
      });
      if (!result.canceled) {
        Blocker.setImage(result.assets[0].uri);
        refresh();
      }
    } catch (error) {
      console.error("Could not choose a block-screen photo.", error);
      showDialog("Photo unavailable", "Could not select that photo.");
    } finally {
      setPhotoBusy(false);
    }
  };

  const saveResetTime = () => {
    const time = parseTime(resetInput);
    if (!time) {
      return showDialog("Invalid time", "Enter a valid 24-hour time, such as 06:00.");
    }
    Blocker.setResetTime(time.hour, time.minute);
    setResetInput(formatTime(time.hour, time.minute));
    refresh();
    showDialog("Reset time saved", `Your daily reset time is now ${formatTime(time.hour, time.minute)}.`);
  };

  const saveProfile = () => {
    const name = profileInput.trim();
    if (!name || name.length > 32) {
      return showDialog("Invalid name", "Enter a name between 1 and 32 characters.");
    }
    Blocker.setProfileName(name);
    refresh();
    showDialog("Profile saved");
  };

  const saveGoal = () => {
    const hours = Number(goalInput.trim());
    const minutes = Math.round(hours * 60);
    if (!Number.isFinite(hours) || minutes < 15 || minutes > 1440) {
      return showDialog("Invalid goal", "Set a daily goal between 15 minutes and 24 hours.");
    }
    Blocker.setDailyGoal(minutes);
    setGoalInput(String(minutes / 60));
    refresh();
    showDialog("Daily goal saved", `Your goal is ${formatMinutes(minutes)} per day.`);
  };

  const saveSchedule = async () => {
    const start = parseTime(scheduleStartInput);
    const end = parseTime(scheduleEndInput);
    if (!start || !end || (start.hour === end.hour && start.minute === end.minute)) {
      return showDialog(
        "Invalid schedule",
        "Enter two different valid 24-hour times, such as 21:00 and 23:00.",
      );
    }
    Blocker.setFocusSchedule(start.hour, start.minute, end.hour, end.minute);
    setScheduleStartInput(formatTime(start.hour, start.minute));
    setScheduleEndInput(formatTime(end.hour, end.minute));
    const updated = read();
    setCfg(updated);
    if (cfg.reminders) {
      try {
        const scheduled = await scheduleFocusReminder(updated);
        if (!scheduled) {
          Blocker.setReminders(false);
          setCfg(read());
          showDialog(
            "Reminder permission needed",
            "The schedule was saved, but reminders are off because notification permission is unavailable.",
          );
          return;
        }
      } catch (error) {
        console.error("Could not update the focus reminder.", error);
        showDialog("Reminder unavailable", "The focus schedule was saved, but the reminder could not be updated.");
        return;
      }
    }
    showDialog("Schedule saved");
  };

  const setTheme = (theme) => {
    Blocker.setTheme(theme);
    refresh();
  };

  const setStrictMode = (enabled) => {
    if (enabled && !cfg.on) {
      showDialog(
        "Accessibility required",
        "Enable Accessibility so Focus can block other apps during your focus schedule and sessions.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Open settings", onPress: () => Blocker.openSettings() },
        ],
      );
      return;
    }
    Blocker.setStrictMode(enabled);
    refresh();
  };

  const setReminders = async (enabled) => {
    try {
      if (enabled) {
        const scheduled = await scheduleFocusReminder(cfg);
        if (!scheduled) {
          showDialog(
            "Notifications disabled",
            "Allow notifications in system settings to receive daily focus reminders.",
          );
          return;
        }
      } else {
        await cancelFocusReminders();
      }
      Blocker.setReminders(enabled);
      refresh();
    } catch (error) {
      console.error("Could not update focus reminders.", error);
      showDialog("Reminder unavailable", "Could not update the daily focus reminder.");
    }
  };

  const setRemainingOverlay = (enabled) => {
    Blocker.setRemainingOverlayEnabled(enabled);
    refresh();
    if (enabled && !cfg.overlay) {
      showDialog(
        "Display permission required",
        "Allow Focus to display over other apps. The tiny remaining-time pill will appear when you open an app with a time limit.",
        [
          { text: "Not now", style: "cancel" },
          { text: "Open settings", onPress: () => Blocker.openOverlay() },
        ],
      );
    }
  };

  const setScrollTracking = (enabled) => {
    if (enabled && !cfg.on) {
      showDialog(
        "Accessibility required",
        "Enable Focus Accessibility to count Shorts, YouTube scrolls, and Instagram Reels.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Open settings", onPress: () => Blocker.openSettings() },
        ],
      );
      return;
    }
    Blocker.setScrollTrackingEnabled(enabled);
    refresh();
  };

  const setScrollOverlay = (enabled) => {
    Blocker.setScrollOverlayEnabled(enabled);
    refresh();
    if (enabled && !cfg.overlay) {
      showDialog(
        "Display permission required",
        "Allow Focus to show the floating scroll count over supported apps.",
        [
          { text: "Not now", style: "cancel" },
          { text: "Allow", onPress: () => Blocker.openOverlay() },
        ],
      );
    }
  };

  const saveScrollLimits = () => {
    const values = [
      braveShortsLimitInput,
      youtubeScrollLimitInput,
      instagramReelsLimitInput,
      combinedScrollLimitInput,
    ].map((value) => value.trim() === "" ? 0 : Number(value));
    if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 10000)) {
      showDialog("Invalid scroll limit", "Enter whole numbers from 0 to 10000. Use 0 for no limit.");
      return;
    }
    try {
      Blocker.setScrollLimits(...values);
      refresh();
      showDialog("Scroll limits saved", "Daily limits apply separately and together.");
    } catch (error) {
      showDialog("Couldn't save limits", String(error?.message || error));
    }
  };

  const setShortsControl = (enabled) => {
    if (enabled && !cfg.on) {
      showDialog(
        "Accessibility required",
        "Enable Focus Accessibility so it can detect YouTube Shorts while Brave is open.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Open settings", onPress: () => Blocker.openSettings() },
        ],
      );
      return;
    }
    Blocker.setShortsControlEnabled(enabled);
    refresh();
  };

  const saveShortsLimit = () => {
    const minutes = Number(shortsLimitInput.trim());
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      showDialog("Invalid Shorts limit", "Enter a whole number from 1 to 1440 minutes.");
      return;
    }
    Blocker.setShortsLimitMinutes(minutes);
    setShortsLimitInput(String(minutes));
    refresh();
    showDialog("Shorts limit saved", `Brave YouTube Shorts are limited to ${formatMinutes(minutes)} per day.`);
  };

  const startSession = (minutes) => {
    if (!cfg.on) {
      showDialog(
        "Accessibility required",
        "Enable Accessibility so Focus can keep other apps blocked during a strict session.",
        [
          { text: "Not now", style: "cancel" },
          { text: "Open settings", onPress: () => Blocker.openSettings() },
        ],
      );
      return;
    }
    if (!cfg.hasFocusPin) {
      showDialog(
        "Set an exit passphrase",
        "Add a passphrase in Settings before starting a locked focus session.",
        [
          { text: "Not now", style: "cancel" },
          { text: "Open settings", onPress: () => setTab("Settings") },
        ],
      );
      return;
    }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
      return showDialog("Invalid duration", "Choose a focus session from 1 to 240 minutes.");
    }
    Blocker.startFocusSession(minutes * 60);
    refresh();
    setTab("Session");
  };

  const toggleSessionPause = () => {
    if (cfg.focusSessionPaused) Blocker.resumeFocusSession();
    else Blocker.pauseFocusSession();
    refresh();
  };

  const endSession = () => {
    Blocker.endFocusSession();
    refresh();
    setTab("Home");
    setExitPromptVisible(false);
    setExitPassphrase("");
    setExitPassphraseError("");
  };

  const confirmSessionExit = () => {
    if (!Blocker.verifyFocusPin(exitPassphrase)) {
      setExitPassphraseError("That passphrase is incorrect.");
      return;
    }
    endSession();
  };

  const saveFocusPin = () => {
    if (sessionActive) {
      return showDialog("Session in progress", "End the current session before changing its passphrase.");
    }
    const pin = focusPinInput.trim();
    if (pin.length < 4 || pin.length > 32) {
      return showDialog("Invalid passphrase", "Use 4 to 32 characters.");
    }
    if (pin !== focusPinConfirm.trim()) {
      return showDialog("Passphrases don't match", "Enter the same passphrase in both fields.");
    }
    Blocker.setFocusPin(pin);
    setFocusPinInput("");
    setFocusPinConfirm("");
    refresh();
    showDialog("Passphrase saved", "You'll need it to end a strict focus session early.");
  };

  const removeFocusPin = () => {
    if (sessionActive) {
      return showDialog("Session in progress", "End the current session before removing its passphrase.");
    }
    showDialog(
      "Remove passphrase?",
      "You will need to set another passphrase before starting a strict session.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          onPress: () => {
            Blocker.clearFocusPin();
            refresh();
            showDialog("Passphrase removed");
          },
        },
      ],
    );
  };

  const saveCustomSession = () => {
    const minutes = Number(customSessionMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
      showDialog("Invalid duration", "Enter a custom session from 1 to 240 minutes.");
      return;
    }
    startSession(minutes);
  };

  const pickerDate = datePickerTarget === "customStart"
    ? customStartDate
    : datePickerTarget === "customEnd"
      ? customEndDate
      : datePickerTarget === "customUntilDate" ||
          datePickerTarget === "customUntilTime"
        ? customRuleUntil
      : datePickerTarget === "compareA"
        ? compareDateA
        : compareDateB;
  const updatePickerDate = (event, selectedDate) => {
    if (Platform.OS === "android") setDatePickerTarget(null);
    if (!selectedDate || event.type === "dismissed") return;
    const selected = new Date(selectedDate);
    if (datePickerTarget === "customUntilDate") {
      const updated = new Date(customRuleUntil);
      updated.setFullYear(selected.getFullYear(), selected.getMonth(), selected.getDate());
      setCustomRuleUntil(updated);
      return;
    }
    if (datePickerTarget === "customUntilTime") {
      const updated = new Date(customRuleUntil);
      updated.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
      setCustomRuleUntil(updated);
      return;
    }
    selected.setHours(12, 0, 0, 0);
    switch (datePickerTarget) {
      case "customStart":
        setCustomStartDate(selected);
        break;
      case "customEnd":
        setCustomEndDate(selected);
        break;
      case "compareA":
        setCompareDateA(selected);
        break;
      case "compareB":
        setCompareDateB(selected);
        break;
      default:
        break;
    }
  };

  const entries = (
    subTab === "Apps"
      ? apps.filter((item) =>
          item.name.toLowerCase().includes(query.trim().toLowerCase()),
        )
      : cfg.words
          .filter((item) => item.includes(query.trim().toLowerCase()))
          .map((item) => ({ id: item, name: item }))
  ).sort((first, second) => first.name.localeCompare(second.name));

  const settingRow = (title, detail, icon, control) => (
    <View style={s.settingRow}>
      <View style={s.settingIcon}>
        <Text style={s.settingIconText}>{icon}</Text>
      </View>
      <View style={s.settingCopy}>
        <Text style={s.bodyBold}>{title}</Text>
        <Text style={s.mutedSmall}>{detail}</Text>
      </View>
      {control}
    </View>
  );

  const saveButton = (title, action) => (
    <TouchableOpacity style={s.primaryButton} onPress={action}>
      <Text style={s.primaryButtonText}>{title}</Text>
    </TouchableOpacity>
  );
  const retryDailyGraph = () => {
    setDailyUsageErrorKey("");
    setStatsRevision((revision) => revision + 1);
  };

  const barChartColumns = visibleDailyUsage.map((minutes, index) => {
    const date = insightDates[index];
    if (!date) return null;
    return (
      <TouchableOpacity
        key={getDateKey(date)}
        style={[s.barColumn, insightDates.length > 7 && s.barColumnWide]}
        onPress={() => setSelectedInsightDay(getDateKey(date))}
        accessibilityRole="button"
        accessibilityLabel={`${formatLongDate(date)}, ${formatMinutes(minutes)} screen time`}
        accessibilityState={{ selected: index === selectedDayIndex }}
      >
        <View
          style={[
            s.bar,
            {
              height: Math.max(7, (minutes / maxDay) * 76),
              backgroundColor: index === selectedDayIndex ? colors.warning : colors.primary,
              opacity: minutes ? 1 : 0.35,
            },
          ]}
        />
        <Text style={s.chartLabel}>{insightLabels[index]}</Text>
      </TouchableOpacity>
    );
  });

  const imageCard = (
    <View style={s.mindfulCard}>
      <View style={s.mindfulCopy}>
        <Text style={s.eyebrow}>A MOMENT FOR YOU</Text>
        <Text style={s.mindfulTitle}>Pause. Breathe. Refocus.</Text>
        <Text style={s.mindfulSubtitle}>
          Small mindful breaks make focus easier.
        </Text>
      </View>
      <Image source={LOGO} style={s.mindfulImage} resizeMode="contain" />
    </View>
  );

  return (
    <View style={[s.screen, tab === "Session" && s.sessionScreen]}>
      {tab === "Limits" ? (
        <View style={s.limitsSearchHeader}>
          <View style={s.searchBox}>
            <Text style={s.searchIcon}>⌕</Text>
            <TextInput
              style={s.searchInput}
              placeholder={subTab === "Apps" ? "Search apps" : "Search blocked terms"}
              placeholderTextColor={colors.muted}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={() => setQuery("")}>
                <Text style={s.searchClear}>×</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      ) : tab === "Settings" ? (
        <View style={s.settingsTopBar}>
          <Text style={s.settingsTitle}>Settings</Text>
          <TouchableOpacity
            style={s.settingsBell}
            onPress={() => setReminders(!cfg.reminders)}
            accessibilityRole="button"
            accessibilityLabel={cfg.reminders ? "Turn reminders off" : "Turn reminders on"}
          >
            <Text style={s.settingsBellText}>🔔</Text>
          </TouchableOpacity>
        </View>
      ) : tab !== "Session" ? (
        <>
          <View style={s.topBar}>
            <Image source={LOGO} style={s.brandLogo} resizeMode="contain" />
            <View style={s.brandCopy}>
              <Text style={s.brandName}>Focus</Text>
              <Text style={s.brandTagline}>Focus better. Live healthier.</Text>
            </View>
          </View>

          <View style={s.pageHeader}>
            <Text style={s.pageTitle}>
              {tab === "Home" ? `Hello, ${cfg.profileName}` : tab}
            </Text>
            <Text style={s.pageSubtitle}>
              {tab === "Home"
                ? "Make a little more room for what matters."
                : "Your screen-time patterns, at a glance."}
            </Text>
          </View>
        </>
      ) : null}

      <View style={[s.pageBody, tab === "Session" && s.sessionPageBody]}>
        {tab === "Session" && sessionActive && (
          <View style={s.sessionContent}>
            <View style={s.sessionHeader}>
              <TouchableOpacity
                style={s.sessionClose}
                onPress={requestSessionExit}
                accessibilityRole="button"
                accessibilityLabel="Close focus timer"
              >
                <Text style={s.sessionCloseText}>×</Text>
              </TouchableOpacity>
              <Text style={s.sessionHeaderTitle}>Focus session</Text>
              <View style={s.sessionHeaderSpacer} />
            </View>
            <View style={s.sessionArtworkWrap}>
              <Image source={LOGO} style={s.sessionArtwork} resizeMode="contain" />
            </View>
            <Ring
              value={sessionRemaining}
              total={Math.max(1, cfg.focusSessionDurationSeconds || sessionRemaining)}
              size={236}
              color={colors.primary}
              track={colors.track}
              ink={colors.ink}
              muted={colors.muted}
              centerValue={`${String(Math.floor(sessionRemaining / 60)).padStart(2, "0")}:${String(sessionRemaining % 60).padStart(2, "0")}`}
              centerCaption="Time left"
              centerValueSize={37}
            />
            <View style={s.sessionGoalPill}>
              <Text style={s.sessionGoalIcon}>◎</Text>
              <Text style={s.sessionGoalText}>Focus Goal: {sessionGoalMinutes} min</Text>
            </View>
            <View style={s.sessionActions}>
              <TouchableOpacity
                style={s.sessionPauseButton}
                onPress={toggleSessionPause}
                accessibilityRole="button"
              >
                <Text style={s.sessionPauseText}>
                  {cfg.focusSessionPaused ? "▶  Resume" : "Ⅱ  Pause"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={s.sessionEndButton}
                onPress={requestSessionExit}
                accessibilityRole="button"
              >
                <Text style={s.sessionEndText}>■  End</Text>
              </TouchableOpacity>
            </View>
            <View style={s.sessionEncouragement}>
              <Text style={s.sessionEncouragementIcon}>✨</Text>
              <Text style={s.sessionEncouragementText}>
                Stay focused,{"\n"}you&apos;re almost there!
              </Text>
            </View>
          </View>
        )}
        {tab === "Home" && (
          <ScrollView
            contentContainerStyle={s.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={s.focusCard}>
              <View style={s.focusCardCopy}>
                <Text style={s.focusEyebrow}>TODAY&apos;S FOCUS TIME</Text>
                <Text style={s.focusTime}>{formatMinutes(todayMinutes)}</Text>
                <Text style={s.focusGoalText}>
                  of {formatMinutes(goalMinutes)} goal
                </Text>
                {!cfg.usage && (
                  <TouchableOpacity onPress={askTimerPermissions}>
                    <Text style={s.focusPermissionLink}>Enable usage access</Text>
                  </TouchableOpacity>
                )}
              </View>
              <Ring
                value={todayMinutes}
                total={goalMinutes}
                size={132}
                color="#F2A007"
                track="rgba(255,255,255,0.2)"
                ink="#FFFFFF"
                muted="#D4D9F4"
              />
            </View>

            <TouchableOpacity
              style={s.goalCard}
              onPress={() => setTab("Settings")}
            >
              <View style={s.goalIcon}>
                <Text style={s.goalEmoji}>🏆</Text>
              </View>
              <View style={s.goalCopy}>
                <Text style={s.bodyBold}>Daily goal</Text>
                <Text style={s.goalValue}>{formatMinutes(goalMinutes)}</Text>
              </View>
              <Text style={s.goalPercent}>{goalPercent}%</Text>
              <Text style={s.chevron}>›</Text>
            </TouchableOpacity>

            <View style={s.card}>
              <View style={s.sectionHeadingRow}>
                <View style={s.sectionIcon}>
                  <Text style={s.sectionEmoji}>🎯</Text>
                </View>
                <View style={s.sectionHeadingCopy}>
                  <Text style={s.cardTitle}>
                    {sessionActive ? "Focus session" : "Start a focus session"}
                  </Text>
                  <Text style={s.mutedSmall}>
                    Strict sessions block other apps; calls and notifications stay available.
                  </Text>
                </View>
              </View>
              {sessionActive ? (
                <>
                  <Text style={s.sessionClock}>
                    {String(Math.floor(sessionRemaining / 60)).padStart(2, "0")}:
                    {String(sessionRemaining % 60).padStart(2, "0")}
                  </Text>
                  <View style={s.sessionButtons}>
                    <TouchableOpacity style={s.primaryButton} onPress={toggleSessionPause}>
                      <Text style={s.primaryButtonText}>
                        {cfg.focusSessionPaused ? "Resume" : "Pause"}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={s.secondaryButton} onPress={requestSessionExit}>
                      <Text style={s.secondaryButtonText}>End</Text>
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity
                    style={s.fullSessionLink}
                    onPress={() => setTab("Session")}
                  >
                    <Text style={s.linkText}>Open full-screen timer ›</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <View style={s.sessionChoices}>
                    {[15, 25, 45].map((minutes) => (
                      <TouchableOpacity
                        key={minutes}
                        style={s.durationButton}
                        onPress={() => startSession(minutes)}
                      >
                        <Text style={s.durationText}>▶ {minutes} min</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <View style={s.customSessionRow}>
                    <Text style={s.customSessionLabel}>Custom</Text>
                    <TextInput
                      style={s.customSessionInput}
                      value={customSessionMinutes}
                      onChangeText={setCustomSessionMinutes}
                      keyboardType="number-pad"
                      maxLength={3}
                      placeholder="30"
                      placeholderTextColor={colors.muted}
                      accessibilityLabel="Custom focus session duration in minutes"
                    />
                    <Text style={s.customSessionLabel}>min</Text>
                    <TouchableOpacity
                      style={s.customSessionButton}
                      onPress={saveCustomSession}
                    >
                      <Text style={s.customSessionButtonText}>Start</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>

            <View style={s.sectionHeadingRow}>
              <Text style={s.sectionTitle}>App usage today</Text>
            </View>
            <View style={s.card}>
              <UsageList list={visibleTodayUsage.slice(0, 4)} styles={s} muted={colors.primary} />
              {!cfg.usage && (
                <Text style={s.mutedText}>
                  Allow Usage access to view your real screen-time data.
                </Text>
              )}
            </View>
            {imageCard}
          </ScrollView>
        )}

        {tab === "Insights" && (
          <ScrollView
            contentContainerStyle={s.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {cfg.scrollTrackingEnabled && (
              <View style={s.card}>
                <Text style={s.cardTitle}>Shorts & Reels</Text>
                <Text style={s.mutedSmall}>Today</Text>
                <View style={s.compareColumns}>
                  {[
                    ["Brave Shorts", scrollStats.braveShorts],
                    ["YouTube scrolls", scrollStats.youtube],
                    ["Instagram Reels", scrollStats.instagramReels],
                  ].map(([label, count]) => (
                    <View key={label} style={s.compareColumn}>
                      <Text style={s.compareDayTitle}>{label}</Text>
                      <Text style={s.compareTotal}>{count}</Text>
                    </View>
                  ))}
                </View>
                <Text style={[s.mutedSmall, { marginTop: 10 }]}>
                  Combined today: {scrollStats.combined}
                </Text>
                {scrollHistory.length > 0 && (
                  <Text style={[s.bodyBold, { marginTop: 12 }]}>
                    {formatLongDate(selectedInsightDate)}:{" "}
                    {(scrollHistory[selectedDayIndex]?.braveShorts || 0)} Brave Shorts ·{" "}
                    {(scrollHistory[selectedDayIndex]?.youtube || 0)} YouTube ·{" "}
                    {(scrollHistory[selectedDayIndex]?.instagramReels || 0)} Reels
                  </Text>
                )}
              </View>
            )}
            <View style={s.card}>
              <Text style={s.cardTitle}>Screen time</Text>
              <View style={s.rangeChoices}>
                {[
                  { label: "Week", value: "week" },
                  { label: "Month", value: "month" },
                  { label: "Custom", value: "custom" },
                ].map((choice) => (
                  <TouchableOpacity
                    key={choice.value}
                    style={[
                      s.rangeChoice,
                      insightsRange === choice.value && s.rangeChoiceActive,
                    ]}
                    onPress={() => setInsightsRange(choice.value)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: insightsRange === choice.value }}
                  >
                    <Text
                      style={[
                        s.rangeChoiceText,
                        insightsRange === choice.value && s.rangeChoiceTextActive,
                      ]}
                    >
                      {choice.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {insightsRange === "custom" && (
                <View style={s.dateRangeRow}>
                  <TouchableOpacity
                    style={s.dateChoice}
                    onPress={() => setDatePickerTarget("customStart")}
                  >
                    <Text style={s.dateChoiceLabel}>FROM</Text>
                    <Text style={s.dateChoiceValue}>{formatDate(customStartDate)}</Text>
                  </TouchableOpacity>
                  <Text style={s.dateRangeSeparator}>—</Text>
                  <TouchableOpacity
                    style={s.dateChoice}
                    onPress={() => setDatePickerTarget("customEnd")}
                  >
                    <Text style={s.dateChoiceLabel}>TO</Text>
                    <Text style={s.dateChoiceValue}>{formatDate(customEndDate)}</Text>
                  </TouchableOpacity>
                </View>
              )}
              {insightsRange === "custom" && !customRangeValid && (
                <Text style={s.validationText}>
                  Choose a valid range of 1 to 31 days. The start must not be after the end.
                </Text>
              )}
              <Text style={s.weekTotal}>
                {dailyGraphLoading
                  ? "Loading…"
                  : dailyGraphFailed
                    ? "Unavailable"
                    : formatMinutes(periodTotal)}
              </Text>
              <Text style={s.mutedSmall}>
                {insightsRange === "custom" && !customRangeValid
                  ? "Selected date range"
                  : insightsRange === "week"
                  ? "Total screen time this week"
                  : insightsRange === "month"
                    ? "Total screen time this month"
                    : `Total screen time across ${customRangeDays} days`}
              </Text>
              {periodChangePercent === null ? (
                <View style={s.changePill}>
                  <Text style={s.changePillNeutral}>No previous-period data</Text>
                </View>
              ) : (
                <View
                  style={[
                    s.changePill,
                    periodChangePercent <= 0 ? s.changePillDown : s.changePillUp,
                  ]}
                >
                  <Text
                    style={[
                      s.changePillText,
                      periodChangePercent <= 0 ? s.changePillDownText : s.changePillUpText,
                    ]}
                  >
                    {periodChangePercent < 0
                      ? `↓ ${Math.abs(periodChangePercent)}% less than previous period`
                      : periodChangePercent > 0
                        ? `↑ ${periodChangePercent}% more than previous period`
                        : "→ No change from previous period"}
                  </Text>
                </View>
              )}
              <View style={s.selectedDayRow}>
                <View style={s.selectedDayCopy}>
                  <Text style={s.selectedDayEyebrow}>SELECTED DAY</Text>
                  <Text style={s.selectedDayDate}>{formatLongDate(selectedInsightDate)}</Text>
                </View>
                <Text style={s.selectedDayTotal}>
                  {dailyGraphLoading
                    ? "Loading…"
                    : dailyGraphFailed
                      ? "—"
                      : formatMinutes(selectedInsightMinutes)}
                </Text>
              </View>
              {dailyGraphLoading ? (
                <View style={s.graphStatus}>
                  <Text style={s.graphStatusText}>Loading daily usage…</Text>
                </View>
              ) : dailyGraphFailed ? (
                <TouchableOpacity style={s.graphStatus} onPress={retryDailyGraph}>
                  <Text style={s.graphStatusText}>Couldn&apos;t load the graph. Tap to retry.</Text>
                </TouchableOpacity>
              ) : insightDates.length > 7 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={s.chartScrollContent}
                >
                  <View
                    style={[
                      s.barChart,
                      s.barChartWide,
                      { width: Math.max(320, insightDates.length * 30) },
                    ]}
                  >
                    {barChartColumns}
                  </View>
                </ScrollView>
              ) : (
                <View
                  style={s.barChart}
                >
                  {barChartColumns}
                </View>
              )}
            </View>

            <View style={s.card}>
              <View style={s.sectionHeadingRow}>
                <View>
                  <Text style={s.cardTitle}>Focus time trend</Text>
                  <Text style={s.mutedSmall}>Daily screen time in this range</Text>
                </View>
                <View style={s.goalPill}>
                  <Text style={s.goalPillText}>
                    {dailyGraphLoading
                      ? "Loading…"
                      : `${formatMinutes(Math.round(periodTotal / Math.max(1, insightDayCount)))} avg/day`}
                  </Text>
                </View>
              </View>
              <View style={s.selectedTrendDay}>
                <Text style={s.selectedTrendDate}>
                  {dailyGraphLoading || dailyGraphFailed
                    ? "Daily screen time"
                    : formatLongDate(selectedInsightDate)}
                </Text>
                <Text style={s.selectedTrendTotal}>
                  {dailyGraphLoading
                    ? "Loading…"
                    : dailyGraphFailed
                      ? "—"
                      : formatMinutes(selectedInsightMinutes)}
                </Text>
              </View>
              {dailyGraphLoading ? (
                <View style={s.graphStatus}>
                  <Text style={s.graphStatusText}>Loading daily usage…</Text>
                </View>
              ) : dailyGraphFailed ? (
                <TouchableOpacity style={s.graphStatus} onPress={retryDailyGraph}>
                  <Text style={s.graphStatusText}>Tap to retry</Text>
                </TouchableOpacity>
              ) : (
                <TrendGraph
                  values={visibleDailyUsage}
                  color={colors.primary}
                  track={colors.track}
                  muted={colors.muted}
                  selectedIndex={selectedDayIndex}
                  onSelect={(index) => {
                    const date = insightDates[index];
                    if (date) setSelectedInsightDay(getDateKey(date));
                  }}
                />
              )}
              <View style={s.chartLabels}>
                {trendLabels.map((label, index) => (
                  <Text key={`${label}-${index}`} style={s.chartLabel}>{label}</Text>
                ))}
              </View>
            </View>

            <View style={s.sectionHeadingRow}>
              <Text style={s.sectionTitle}>Top apps in this period</Text>
              <Text style={s.mutedSmall}>Most used</Text>
            </View>
            <View style={s.card}>
              <UsageList
                list={visibleRangeUsage.slice(0, 6)}
                styles={s}
                muted={colors.primary}
              />
              {!cfg.usage && (
                <TouchableOpacity onPress={askTimerPermissions}>
                  <Text style={s.linkText}>Enable Usage access to see your stats</Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={s.sectionHeadingRow}>
              <Text style={s.sectionTitle}>Compare two days</Text>
              <Text style={s.mutedSmall}>Updates automatically</Text>
            </View>
            <View style={s.card}>
              <View style={s.compareDateRow}>
                <TouchableOpacity
                  style={s.compareDateButton}
                  onPress={() => setDatePickerTarget("compareA")}
                >
                  <Text style={s.dateChoiceLabel}>DAY 1</Text>
                  <Text style={s.dateChoiceValue}>{formatDate(compareDateA)}</Text>
                </TouchableOpacity>
                <Text style={s.dateRangeSeparator}>VS</Text>
                <TouchableOpacity
                  style={s.compareDateButton}
                  onPress={() => setDatePickerTarget("compareB")}
                >
                  <Text style={s.dateChoiceLabel}>DAY 2</Text>
                  <Text style={s.dateChoiceValue}>{formatDate(compareDateB)}</Text>
                </TouchableOpacity>
              </View>
              <View style={s.compareColumns}>
                {[{
                  label: formatDate(compareDateA),
                  total: compareTotalA,
                  apps: visibleCompareUsageA,
                }, {
                  label: formatDate(compareDateB),
                  total: compareTotalB,
                  apps: visibleCompareUsageB,
                }].map((day, index) => (
                  <View key={`${day.label}-${index}`} style={s.compareColumn}>
                    <Text style={s.compareDayTitle}>{day.label}</Text>
                    <Text style={s.compareTotal}>{formatMinutes(day.total)}</Text>
                    {day.apps.slice(0, 3).map((app) => (
                      <View key={app.id} style={s.compareAppRow}>
                        <Text numberOfLines={1} style={s.compareAppName}>{app.name}</Text>
                        <Text style={s.compareAppTime}>{formatMinutes(app.min)}</Text>
                      </View>
                    ))}
                    {day.apps.length === 0 && (
                      <Text style={s.mutedSmall}>No usage recorded</Text>
                    )}
                  </View>
                ))}
              </View>
              {compareChangePercent === null ? (
                <Text style={s.compareResultNeutral}>
                  No usage on Day 1 to calculate a percentage change.
                </Text>
              ) : (
                <Text
                  style={[
                    s.compareResult,
                    compareChangePercent <= 0
                      ? s.changePillDownText
                      : s.changePillUpText,
                  ]}
                >
                  {compareChangePercent < 0
                    ? `↓ ${Math.abs(compareChangePercent)}% less on Day 2`
                    : compareChangePercent > 0
                      ? `↑ ${compareChangePercent}% more on Day 2`
                      : "→ Same screen time on both days"}
                </Text>
              )}
            </View>

            <View style={s.goalSummaryCard}>
              <Ring
                value={todayMinutes}
                total={goalMinutes}
                size={86}
                color={colors.primary}
                track={colors.track}
                ink={colors.ink}
                muted={colors.muted}
              />
              <View style={s.goalSummaryCopy}>
                <Text style={s.bodyBold}>Daily goal</Text>
                <Text style={s.mutedSmall}>
                  {goalPercent >= 100
                    ? "Goal complete. Great work!"
                    : `${formatMinutes(todayMinutes)} of ${formatMinutes(goalMinutes)}`}
                </Text>
              </View>
            </View>
          </ScrollView>
        )}

        {tab === "Limits" && (
          <View style={s.limitsBody}>
            <FlatList
              data={entries}
              extraData={`${now}-${JSON.stringify(cfg.rules)}-${JSON.stringify(cfg.wordLocks)}`}
              keyExtractor={(item) => item.id}
              contentContainerStyle={s.limitsList}
              ListHeaderComponent={
                <View>
                  <View style={s.segment}>
                    {["Apps", "Blocked Terms"].map((item) => (
                      <TouchableOpacity
                        key={item}
                        style={[s.segmentButton, subTab === item && s.segmentButtonActive]}
                        onPress={() => {
                          setSubTab(item);
                          setQuery("");
                        }}
                      >
                        <Text style={[s.segmentText, subTab === item && s.segmentTextActive]}>
                          {item}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  {imageCard}
                  {subTab === "Blocked Terms" && (
                    <>
                      <View style={s.addWordBox}>
                        <TextInput
                          style={s.addWordInput}
                          placeholder="Enter a word or website"
                          placeholderTextColor={colors.muted}
                          autoCapitalize="none"
                          value={word}
                          onChangeText={setWord}
                          onSubmitEditing={addWord}
                          returnKeyType="done"
                        />
                        <TouchableOpacity
                          style={s.addButton}
                          onPress={addWord}
                          accessibilityLabel="Add blocked term without an end time"
                        >
                          <Text style={s.addButtonText}>+</Text>
                        </TouchableOpacity>
                      </View>
                      <TouchableOpacity
                        style={s.timedTermButton}
                        onPress={addWordUntil}
                      >
                        <Text style={s.timedTermText}>Add term until a date & time</Text>
                      </TouchableOpacity>
                    </>
                  )}
                  <View style={s.limitsListHeading}>
                    <View>
                      <Text style={s.sectionTitle}>
                        {subTab === "Apps" ? "Your apps" : "Blocked terms"}
                      </Text>
                      <Text style={s.mutedSmall}>
                        {subTab === "Apps"
                          ? `${entries.length} apps found`
                          : `${entries.length} terms blocked`}
                      </Text>
                    </View>
                    <View style={s.sortPill}>
                      <Text style={s.sortPillText}>A–Z</Text>
                    </View>
                  </View>
                </View>
              }
              ListEmptyComponent={
                <View style={s.emptyCard}>
                  <Text style={s.bodyBold}>
                    {query ? "No results found" : "No blocked terms yet"}
                  </Text>
                  <Text style={s.mutedSmall}>
                    {query
                      ? "Try another search."
                      : "Add a blocked word or website above."}
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const isApp = subTab === "Apps";
                const saved = isApp ? cfg.rules[item.id] : cfg.words.includes(item.id);
                const wordUntil = isApp ? 0 : Number(cfg.wordUntil[item.id] || 0);
                const lockUntil = isApp
                  ? cfg.ruleLocks[item.id]
                  : cfg.wordLocks[item.id];
                const locked = Number(lockUntil) > now;
                return (
                  <View style={s.appCard}>
                    <View style={s.appCardHeader}>
                      {isApp ? (
                        <AppIcon id={item.id} name={item.name} styles={s} />
                      ) : (
                        <Letter name={item.name} styles={s} />
                      )}
                      <View style={s.appCopy}>
                        <Text style={s.bodyBold} numberOfLines={1}>{item.name}</Text>
                        <Text style={s.mutedSmall}>
                          {isApp
                            ? saved
                              ? `${saved.per === "hour"
                                ? `${saved.min} min per hour`
                                : saved.per === "interval"
                                  ? `${saved.min} min every ${saved.intervalMinutes / 60} hours`
                                  : saved.per === "until"
                                    ? `Blocked until ${formatDateTime(new Date(saved.until))}`
                                    : `${saved.min} min per day`}${saved.expiresAt
                                ? ` • Until ${formatDateTime(new Date(saved.expiresAt))}`
                                : ""}`
                              : "Set a daily or hourly limit"
                            : wordUntil > now
                              ? `Blocked until ${formatDateTime(new Date(wordUntil))}`
                              : "Blocked keyword or website"}
                        </Text>
                      </View>
                      {locked && <Text style={s.lockBadge}>🔒</Text>}
                    </View>
                    {isApp && (
                      <View style={s.options}>
                        {OPTIONS.map((option) => {
                          const selected = option.custom
                            ? Boolean(
                                saved &&
                                  (saved.expiresAt ||
                                    !OPTIONS.some(
                                      (preset) =>
                                        !preset.custom &&
                                        saved.min === preset.min &&
                                        saved.per === preset.per,
                                    )),
                              )
                            : saved?.min === option.min && saved?.per === option.per;
                          return (
                            <TouchableOpacity
                              key={option.label}
                              style={[
                                s.option,
                                selected && s.optionSelected,
                                locked && s.optionLocked,
                              ]}
                              onPress={() => !locked && setRule(item, option)}
                              disabled={locked}
                            >
                              <Text style={[s.optionText, selected && s.optionTextSelected]}>
                                {option.label}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    )}
                    {locked && (
                      <Text style={s.lockText}>
                        🔒 Locked until {isApp && saved?.expiresAt
                          ? formatDateTime(new Date(saved.expiresAt))
                          : isApp && saved?.per === "until"
                            ? formatDateTime(new Date(saved.until))
                          : wordUntil > now
                            ? formatDateTime(new Date(wordUntil))
                            : cfg.resetTime}
                      </Text>
                    )}
                    {saved && !locked && (
                      <TouchableOpacity onPress={() => remove(item.id)}>
                        <Text style={s.removeText}>Remove</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              }}
            />
          </View>
        )}

        {tab === "Settings" && (
          <ScrollView
            contentContainerStyle={s.settingsContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={s.profileCard}>
              <Image source={LOGO} style={s.profileImage} resizeMode="contain" />
              <View style={s.profileCopy}>
                <Text style={s.bodyBold}>{cfg.profileName}</Text>
                <Text style={s.profileStatus}>
                  <Text style={s.onlineDot}>● </Text>
                  {cfg.strictMode ? "Strict focus enabled" : "Focus mode ready"}
                </Text>
              </View>
              <Text style={s.chevron}>›</Text>
            </View>
            <View style={s.card}>
              <Text style={s.sectionEyebrow}>PROFILE</Text>
              <TextInput
                style={s.input}
                value={profileInput}
                onChangeText={setProfileInput}
                placeholder="Your name"
                placeholderTextColor={colors.muted}
                maxLength={32}
              />
              {saveButton("Save profile", saveProfile)}
            </View>

            <Text style={s.sectionEyebrow}>FOCUS PREFERENCES</Text>
            <View style={s.card}>
              {settingRow(
                "Daily goal",
                `Current goal: ${formatMinutes(goalMinutes)}`,
                "🏆",
                <View style={s.settingValue}>
                  <Text style={s.settingValueText}>Goal</Text>
                </View>,
              )}
              <TextInput
                style={s.input}
                value={goalInput}
                onChangeText={setGoalInput}
                keyboardType="decimal-pad"
                placeholder="Hours per day (for example 3)"
                placeholderTextColor={colors.muted}
              />
              {saveButton("Save daily goal", saveGoal)}
              <View style={s.divider} />
              {settingRow(
                "Focus schedule",
                `${cfg.scheduleStart} – ${cfg.scheduleEnd}`,
                "◷",
                <Text style={s.scheduleBadge}>Daily</Text>,
              )}
              <Text style={s.mutedSmall}>
                Strict Mode blocks other apps during these hours.
              </Text>
              <View style={s.timeFields}>
                <TextInput
                  style={[s.input, s.timeInput]}
                  value={scheduleStartInput}
                  onChangeText={setScheduleStartInput}
                  placeholder="21:00"
                  placeholderTextColor={colors.muted}
                  keyboardType="default"
                  maxLength={5}
                  accessibilityLabel="Focus schedule start time"
                />
                <Text style={s.timeSeparator}>to</Text>
                <TextInput
                  style={[s.input, s.timeInput]}
                  value={scheduleEndInput}
                  onChangeText={setScheduleEndInput}
                  placeholder="23:00"
                  placeholderTextColor={colors.muted}
                  keyboardType="default"
                  maxLength={5}
                  accessibilityLabel="Focus schedule end time"
                />
                <Text style={s.timeHint}>24-hour time</Text>
              </View>
              {saveButton("Save schedule", saveSchedule)}
              <View style={s.divider} />
              {settingRow(
                "Strict Mode",
                "Block third-party apps during sessions and scheduled focus.",
                "🛡️",
                <Switch
                  value={cfg.strictMode}
                  onValueChange={setStrictMode}
                  trackColor={{ false: colors.track, true: colors.primary }}
                />,
              )}
              <Text style={s.strictNote}>
                Phone, Settings, Focus, and the Home screen remain available.
                Accessibility must be enabled.
              </Text>
            </View>

            {Platform.OS === "android" && (
              <>
                <Text style={s.sectionEyebrow}>APP & BROWSER TIME CONTROLS</Text>
                <View style={s.card}>
                  {settingRow(
                    "Remaining-time overlay",
                    "Show a tiny floating timer in apps with a saved limit. Drag it anywhere on screen.",
                    "◷",
                    <Switch
                      value={cfg.remainingOverlayEnabled}
                      onValueChange={setRemainingOverlay}
                      trackColor={{ false: colors.track, true: colors.primary }}
                      accessibilityLabel="Show remaining app time in a floating overlay"
                    />,
                  )}
                  {!cfg.overlay && (
                    <TouchableOpacity
                      style={s.inlineAction}
                      onPress={() => Blocker.openOverlay()}
                    >
                      <Text style={s.inlineActionText}>Allow display over apps</Text>
                    </TouchableOpacity>
                  )}
                  <View style={s.divider} />
                  {settingRow(
                    "Brave YouTube Shorts limit",
                    "Count time only while YouTube Shorts is open in Brave.",
                    "▶",
                    <Switch
                      value={cfg.shortsControlEnabled}
                      onValueChange={setShortsControl}
                      trackColor={{ false: colors.track, true: colors.primary }}
                      accessibilityLabel="Enable YouTube Shorts time limit in Brave"
                    />,
                  )}
                  <Text style={s.mutedSmall}>
                    Requires Accessibility. Shorts detection depends on page details exposed by Brave.
                  </Text>
                  <Text style={[s.bodyBold, { marginTop: 12 }]}>Daily Shorts allowance (minutes)</Text>
                  <TextInput
                    style={s.input}
                    value={shortsLimitInput}
                    onChangeText={setShortsLimitInput}
                    keyboardType="number-pad"
                    maxLength={4}
                    placeholder="10"
                    placeholderTextColor={colors.muted}
                    accessibilityLabel="Daily YouTube Shorts limit in minutes"
                  />
                  {saveButton("Save Shorts limit", saveShortsLimit)}
                </View>

                <View style={s.card}>
                  {settingRow(
                    "Scroll & reel counter",
                    "Count Brave YouTube Shorts, YouTube app scrolls, and Instagram Reels.",
                    "↕",
                    <Switch
                      value={cfg.scrollTrackingEnabled}
                      onValueChange={setScrollTracking}
                      trackColor={{ false: colors.track, true: colors.primary }}
                      accessibilityLabel="Enable scroll and reel tracking"
                    />,
                  )}
                  {settingRow(
                    "Floating scroll count",
                    "Show today's count and limit like a compact pill on supported apps.",
                    "◉",
                    <Switch
                      value={cfg.scrollOverlayEnabled}
                      onValueChange={setScrollOverlay}
                      trackColor={{ false: colors.track, true: colors.primary }}
                      accessibilityLabel="Show floating scroll count"
                    />,
                  )}
                  {!cfg.overlay && cfg.scrollOverlayEnabled && (
                    <TouchableOpacity
                      style={s.inlineAction}
                      onPress={() => Blocker.openOverlay()}
                    >
                      <Text style={s.inlineActionText}>Allow display over apps</Text>
                    </TouchableOpacity>
                  )}
                  <View style={s.divider} />
                  {[
                    ["Brave YouTube Shorts", braveShortsLimitInput, setBraveShortsLimitInput, "0"],
                    ["YouTube app scrolls", youtubeScrollLimitInput, setYoutubeScrollLimitInput, "0"],
                    ["Instagram Reels", instagramReelsLimitInput, setInstagramReelsLimitInput, "0"],
                    ["Combined daily limit", combinedScrollLimitInput, setCombinedScrollLimitInput, "0"],
                  ].map(([label, value, setter, placeholder]) => (
                    <View key={label}>
                      <Text style={[s.bodyBold, { marginTop: 12 }]}>{label}</Text>
                      <TextInput
                        style={s.input}
                        value={value}
                        onChangeText={setter}
                        keyboardType="number-pad"
                        maxLength={5}
                        placeholder={placeholder}
                        placeholderTextColor={colors.muted}
                        accessibilityLabel={`${label} daily scroll limit`}
                      />
                    </View>
                  ))}
                  <Text style={s.mutedSmall}>0 means no limit. Limit blocking uses Accessibility.</Text>
                  {saveButton("Save scroll limits", saveScrollLimits)}
                </View>
              </>
            )}

            <Text style={s.sectionEyebrow}>SESSION SECURITY</Text>
            <View style={s.card}>
              {settingRow(
                "Strict focus sessions",
                "Other apps are blocked while a session is active. Calls and the notification shade remain available.",
                "🔒",
                <Text style={s.settingValueText}>
                  {cfg.hasFocusPin ? "Ready" : "Setup needed"}
                </Text>,
              )}
              <Text style={s.strictNote}>
                Use the passphrase to end early. Android still allows system-level force-stop, uninstall, and shutdown.
              </Text>
              <TextInput
                style={s.input}
                value={focusPinInput}
                onChangeText={setFocusPinInput}
                placeholder={cfg.hasFocusPin ? "New passphrase" : "Create passphrase"}
                placeholderTextColor={colors.muted}
                secureTextEntry
                maxLength={32}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="Focus session exit passphrase"
              />
              <TextInput
                style={s.input}
                value={focusPinConfirm}
                onChangeText={setFocusPinConfirm}
                placeholder="Confirm passphrase"
                placeholderTextColor={colors.muted}
                secureTextEntry
                maxLength={32}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="Confirm focus session passphrase"
              />
              {saveButton("Save passphrase", saveFocusPin)}
              {cfg.hasFocusPin && (
                <TouchableOpacity style={s.removePinButton} onPress={removeFocusPin}>
                  <Text style={s.removeText}>Remove passphrase</Text>
                </TouchableOpacity>
              )}
            </View>

            <Text style={s.sectionEyebrow}>NOTIFICATIONS</Text>
            <View style={s.card}>
              {settingRow(
                "Focus reminders",
                `Daily reminder at ${cfg.scheduleStart}`,
                "🔔",
                <Switch
                  value={cfg.reminders}
                  onValueChange={setReminders}
                  trackColor={{ false: colors.track, true: colors.primary }}
                />,
              )}
              <Text style={s.strictNote}>
                Reminders follow your focus schedule and require notification permission.
              </Text>
            </View>

            <Text style={s.sectionEyebrow}>APPEARANCE</Text>
            <View style={s.card}>
              {settingRow(
                "Theme",
                "Choose a light or dark appearance.",
                "🌙",
                <Text style={s.settingValueText}>
                  {cfg.theme === "dark" ? "Dark" : "Light"}
                </Text>,
              )}
              <View style={s.themeChoices}>
                {["light", "dark"].map((theme) => (
                  <TouchableOpacity
                    key={theme}
                    style={[
                      s.themeChoice,
                      cfg.theme === theme && s.themeChoiceActive,
                    ]}
                    onPress={() => setTheme(theme)}
                  >
                    <Text
                      style={[
                        s.themeChoiceText,
                        cfg.theme === theme && s.themeChoiceTextActive,
                      ]}
                    >
                      {theme === "light" ? "☀️  Light" : "🌙  Dark"}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <Text style={s.sectionEyebrow}>BLOCK SCREEN</Text>
            <View style={s.card}>
              {settingRow(
                "Block screen photo",
                cfg.hasImage ? "A custom photo is set." : "Choose a photo for blocked apps.",
                "▧",
                <TouchableOpacity
                  style={s.inlineAction}
                  onPress={pickImage}
                  disabled={photoBusy}
                >
                  <Text style={s.inlineActionText}>
                    {photoBusy ? "Opening…" : cfg.hasImage ? "Change" : "Choose"}
                  </Text>
                </TouchableOpacity>,
              )}
              {cfg.imageUri ? (
                <Image
                  source={{ uri: cfg.imageUri }}
                  style={s.blockPhotoPreview}
                  resizeMode="cover"
                />
              ) : null}
              <View style={s.divider} />
              <Text style={s.bodyBold}>Block screen message</Text>
              <TextInput
                style={[s.input, s.messageInput]}
                multiline
                value={messageInput}
                onChangeText={setMessageInput}
                placeholder="Write the message shown when an app is blocked"
                placeholderTextColor={colors.muted}
              />
              {saveButton("Save message", () => {
                Blocker.setText(messageInput);
                setCfg(read());
                showDialog("Saved", "Your block-screen message was updated.");
              })}
              <TouchableOpacity
                style={s.previewButton}
                onPress={() => setPreviewVisible(true)}
              >
                <Text style={s.previewButtonText}>Preview block screen</Text>
              </TouchableOpacity>
            </View>

            <Text style={s.sectionEyebrow}>MORE</Text>
            <View style={s.card}>
              <TouchableOpacity
                style={s.moreRow}
                onPress={() => setTab("Limits")}
              >
                <Text style={s.moreIcon}>⊘</Text>
                <Text style={s.moreLabel}>Blocked Terms</Text>
                <Text style={s.chevron}>›</Text>
              </TouchableOpacity>
              <View style={s.divider} />
              <TouchableOpacity
                style={s.moreRow}
                onPress={() =>
                  showDialog(
                    "Privacy",
                    "Your profile, limits, and focus preferences stay on this device. Focus reads usage data locally to show your screen-time insights.",
                  )
                }
              >
                <Text style={s.moreIcon}>♢</Text>
                <Text style={s.moreLabel}>Privacy</Text>
                <Text style={s.chevron}>›</Text>
              </TouchableOpacity>
              <View style={s.divider} />
              <TouchableOpacity
                style={s.moreRow}
                onPress={() =>
                  showDialog(
                    "About Focus",
                    "Focus helps you build healthier screen habits with mindful sessions and app limits.",
                  )
                }
              >
                <Text style={s.moreIcon}>ⓘ</Text>
                <Text style={s.moreLabel}>Help & About</Text>
                <Text style={s.chevron}>›</Text>
              </TouchableOpacity>
            </View>

            <Text style={s.sectionEyebrow}>PERMISSIONS & LIMITS</Text>
            <View style={s.card}>
              {settingRow(
                "Timer permissions",
                "Usage access and display over other apps",
                "◷",
                <TouchableOpacity style={s.inlineAction} onPress={askTimerPermissions}>
                  <Text style={s.inlineActionText}>
                    {timerReady ? "Enabled ✓" : "Enable"}
                  </Text>
                </TouchableOpacity>,
              )}
              {settingRow(
                "Accessibility",
                "Required for blocked words and Strict Mode",
                "◎",
                <TouchableOpacity
                  style={s.inlineAction}
                  onPress={() => Blocker.openSettings()}
                >
                  <Text style={s.inlineActionText}>{cfg.on ? "Enabled ✓" : "Enable"}</Text>
                </TouchableOpacity>,
              )}
              {settingRow(
                "Delete protection",
                "Help prevent Focus from being uninstalled",
                "◇",
                <TouchableOpacity
                  style={s.inlineAction}
                  onPress={() => Blocker.enableAdmin()}
                >
                  <Text style={s.inlineActionText}>{cfg.admin ? "Enabled ✓" : "Enable"}</Text>
                </TouchableOpacity>,
              )}
              <View style={s.divider} />
              <Text style={s.bodyBold}>Daily limit reset</Text>
              <Text style={s.mutedSmall}>
                App limits unlock and daily usage resets at this local time.
              </Text>
              <View style={s.timeFields}>
                <TextInput
                  style={[s.input, s.timeInput]}
                  value={resetInput}
                  onChangeText={setResetInput}
                  placeholder="06:00"
                  placeholderTextColor={colors.muted}
                  keyboardType="default"
                  maxLength={5}
                  accessibilityLabel="Daily limits reset time"
                />
                <Text style={s.timeHint}>24-hour time</Text>
              </View>
              {saveButton("Save reset time", saveResetTime)}
            </View>
          </ScrollView>
        )}
      </View>

      {tab !== "Session" && (
        <View style={s.bottomNav}>
          {TABS.map((item) => (
            <TouchableOpacity
              key={item.name}
              style={s.navItem}
              onPress={() => setTab(item.name)}
              accessibilityRole="button"
              accessibilityLabel={item.name}
            >
              <Text style={[s.navIcon, tab !== item.name && s.navIconInactive]}>
                {item.icon}
              </Text>
              <Text style={[s.navLabel, tab === item.name && s.navLabelActive]}>
                {item.name}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      {tab === "Session" && (
        <Svg
          pointerEvents="none"
          style={s.sessionWaves}
          width="100%"
          height="84"
          viewBox="0 0 360 84"
          preserveAspectRatio="none"
        >
          <Path
            d="M0 26 C54 1 98 9 148 28 C199 48 244 47 292 21 C320 6 342 10 360 20 V84 H0 Z"
            fill={colors.accent}
          />
          <Path
            d="M0 51 C54 30 102 37 151 52 C205 70 253 69 304 48 C327 39 347 41 360 47 V84 H0 Z"
            fill={colors.soft}
            opacity={0.85}
          />
        </Svg>
      )}
      {customRule && (
        <View style={s.customRuleOverlay}>
          <View style={s.customRuleCard}>
            <Text style={s.customRuleTitle}>
              {customRuleMode === "until"
                ? customRule.isTerm ? "Timed blocked term" : "Block until date & time"
                : "Custom app limit"}
            </Text>
            <Text style={s.customRuleSubtitle}>{customRule.name}</Text>
            {customRuleMode === "until" ? (
              <>
                <Text style={s.customRuleLabel}>Keep blocked until</Text>
                <View style={s.untilPickerRow}>
                  <TouchableOpacity
                    style={s.untilPickerButton}
                    onPress={() => setDatePickerTarget("customUntilDate")}
                  >
                    <Text style={s.untilPickerLabel}>DATE</Text>
                    <Text style={s.untilPickerValue}>{formatDate(customRuleUntil)}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={s.untilPickerButton}
                    onPress={() => setDatePickerTarget("customUntilTime")}
                  >
                    <Text style={s.untilPickerLabel}>TIME</Text>
                    <Text style={s.untilPickerValue}>
                      {formatTime(customRuleUntil.getHours(), customRuleUntil.getMinutes())}
                    </Text>
                  </TouchableOpacity>
                </View>
                <Text style={s.customRuleHint}>
                  This {customRule.isTerm ? "term" : "app"} will stay blocked until the selected local time.
                </Text>
              </>
            ) : (
              <>
                <Text style={s.customRuleLabel}>Allowed screen time</Text>
                <View style={s.customUnitRow}>
                  <TextInput
                    style={[s.input, s.customUnitInput]}
                    value={customAllowance}
                    onChangeText={(value) => {
                      setCustomAllowance(value);
                      setCustomRuleError("");
                    }}
                    keyboardType="number-pad"
                    maxLength={customAllowanceUnit === "hours" ? 2 : 4}
                    placeholder="10"
                    placeholderTextColor={colors.muted}
                    accessibilityLabel={`Allowed screen time in ${customAllowanceUnit}`}
                  />
                  {[
                    { label: "Minutes", value: "minutes" },
                    { label: "Hours", value: "hours" },
                  ].map((unit) => (
                    <TouchableOpacity
                      key={unit.value}
                      style={[
                        s.customUnitButton,
                        customAllowanceUnit === unit.value && s.customPeriodChoiceActive,
                      ]}
                      onPress={() => {
                        setCustomAllowanceUnit(unit.value);
                        setCustomRuleError("");
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: customAllowanceUnit === unit.value }}
                    >
                      <Text
                        style={[
                          s.customPeriodText,
                          customAllowanceUnit === unit.value && s.customPeriodTextActive,
                        ]}
                      >
                        {unit.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={s.customRuleLabel}>Reset period</Text>
                <View style={s.customPeriodChoices}>
                  {[
                    { label: "Every few hours", value: "interval" },
                    { label: "Daily", value: "day" },
                  ].map((choice) => (
                    <TouchableOpacity
                      key={choice.value}
                      style={[
                        s.customPeriodChoice,
                        customPeriodMode === choice.value && s.customPeriodChoiceActive,
                      ]}
                      onPress={() => {
                        setCustomPeriodMode(choice.value);
                        setCustomRuleError("");
                      }}
                    >
                      <Text
                        style={[
                          s.customPeriodText,
                          customPeriodMode === choice.value && s.customPeriodTextActive,
                        ]}
                      >
                        {choice.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {customPeriodMode === "interval" ? (
                  <View style={s.customIntervalRow}>
                    <Text style={s.customRuleLabel}>Reset every</Text>
                    <TextInput
                      style={[s.input, s.customIntervalInput]}
                      value={customIntervalHours}
                      onChangeText={(value) => {
                        setCustomIntervalHours(value);
                        setCustomRuleError("");
                      }}
                      keyboardType="number-pad"
                      maxLength={2}
                      placeholder="2"
                      placeholderTextColor={colors.muted}
                      accessibilityLabel="Reset interval in hours"
                    />
                    <Text style={s.customRuleLabel}>hours</Text>
                  </View>
                ) : (
                  <Text style={s.customRuleHint}>
                    The limit resets at your configured daily reset time ({cfg.resetTime}).
                  </Text>
                )}
                <Text style={s.customRuleHint}>
                  Time is measured while this app is in use. Hour-based periods start at your daily reset time.
                </Text>
                <View style={s.customExpiryRow}>
                  <Text style={[s.customRuleLabel, { marginTop: 0 }]}>
                    End this limit on a date & time
                  </Text>
                  <Switch
                    value={customRuleHasEndDate}
                    onValueChange={(enabled) => {
                      setCustomRuleHasEndDate(enabled);
                      setCustomRuleError("");
                    }}
                    trackColor={{ false: colors.track, true: colors.primary }}
                    thumbColor={colors.card}
                    accessibilityLabel="Set an end date and time for this app limit"
                  />
                </View>
                {customRuleHasEndDate && (
                  <>
                    <View style={s.untilPickerRow}>
                      <TouchableOpacity
                        style={s.untilPickerButton}
                        onPress={() => setDatePickerTarget("customUntilDate")}
                      >
                        <Text style={s.untilPickerLabel}>DATE</Text>
                        <Text style={s.untilPickerValue}>{formatDate(customRuleUntil)}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={s.untilPickerButton}
                        onPress={() => setDatePickerTarget("customUntilTime")}
                      >
                        <Text style={s.untilPickerLabel}>TIME</Text>
                        <Text style={s.untilPickerValue}>
                          {formatTime(customRuleUntil.getHours(), customRuleUntil.getMinutes())}
                        </Text>
                      </TouchableOpacity>
                    </View>
                    <Text style={s.customRuleHint}>
                      This limit and its settings stay locked until the selected time.
                    </Text>
                  </>
                )}
              </>
            )}
            {customRuleError ? (
              <Text style={s.customRuleError}>{customRuleError}</Text>
            ) : null}
            <View style={s.customRuleActions}>
              <TouchableOpacity
                style={s.customRuleCancel}
                onPress={() => {
                  setCustomRule(null);
                  setCustomRuleError("");
                }}
              >
                <Text style={s.customRuleCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.customRuleSave} onPress={saveCustomRule}>
                <Text style={s.customRuleSaveText}>
                  {customRuleMode === "until" ? "Save block" : "Continue"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}
      {exitPromptVisible && (
        <View style={s.exitPromptOverlay}>
          <View style={s.exitPromptCard}>
            <Text style={s.exitPromptTitle}>End focus session?</Text>
            <Text style={s.exitPromptMessage}>
              Enter your passphrase to stop this session early.
            </Text>
            <TextInput
              style={s.input}
              value={exitPassphrase}
              onChangeText={(value) => {
                setExitPassphrase(value);
                setExitPassphraseError("");
              }}
              placeholder="Session passphrase"
              placeholderTextColor={colors.muted}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={32}
              accessibilityLabel="Enter passphrase to end focus session"
            />
            {exitPassphraseError ? (
              <Text style={s.exitPromptError}>{exitPassphraseError}</Text>
            ) : null}
            <View style={s.exitPromptActions}>
              <TouchableOpacity
                style={s.exitPromptStay}
                onPress={() => setExitPromptVisible(false)}
              >
                <Text style={s.exitPromptStayText}>Stay focused</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={s.exitPromptEnd}
                onPress={confirmSessionExit}
              >
                <Text style={s.exitPromptEndText}>End session</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}
      {previewVisible && (
        <View style={s.previewOverlay}>
          <View style={s.previewHeader}>
            <TouchableOpacity
              style={s.sessionClose}
              onPress={() => setPreviewVisible(false)}
              accessibilityRole="button"
              accessibilityLabel="Close preview"
            >
              <Text style={s.sessionCloseText}>×</Text>
            </TouchableOpacity>
            <Text style={s.previewHeaderTitle}>Block screen preview</Text>
            <View style={s.sessionHeaderSpacer} />
          </View>
          <View style={s.previewCard}>
            <Image
              source={cfg.imageUri ? { uri: cfg.imageUri } : LOGO}
              style={s.previewArtwork}
              resizeMode="contain"
            />
            <Text style={s.previewMessage}>
              {messageInput.trim() || cfg.text || "Pause. Remember your goal."}
            </Text>
            <Text style={s.previewHint}>This is what you&apos;ll see when an app is blocked.</Text>
          </View>
          <TouchableOpacity
            style={s.previewDoneButton}
            onPress={() => setPreviewVisible(false)}
          >
            <Text style={s.previewDoneText}>Done</Text>
          </TouchableOpacity>
        </View>
      )}
      {datePickerTarget && (
        Platform.OS === "ios" ? (
          <View
            style={[
              s.datePickerOverlay,
              datePickerTarget.startsWith("customUntil") && s.scheduleDatePickerOverlay,
            ]}
          >
            <View style={s.datePickerCard}>
              <DateTimePicker
                value={pickerDate}
                mode={datePickerTarget === "customUntilTime" ? "time" : "date"}
                display="spinner"
                maximumDate={datePickerTarget.startsWith("customUntil")
                  ? undefined
                  : new Date(now)}
                minimumDate={datePickerTarget === "customUntilDate"
                  ? new Date(now)
                  : undefined}
                onChange={updatePickerDate}
              />
              <TouchableOpacity
                style={s.datePickerDone}
                onPress={() => setDatePickerTarget(null)}
              >
                <Text style={s.datePickerDoneText}>Done</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <DateTimePicker
            value={pickerDate}
            mode={datePickerTarget === "customUntilTime" ? "time" : "date"}
            display="default"
            maximumDate={datePickerTarget.startsWith("customUntil")
              ? undefined
              : new Date(now)}
            minimumDate={datePickerTarget === "customUntilDate"
              ? new Date(now)
              : undefined}
            onChange={updatePickerDate}
          />
        )
      )}
      {dialog && (
        <Modal
          visible
          transparent
          animationType="fade"
          statusBarTranslucent
          navigationBarTranslucent={Platform.OS === "android"}
          onRequestClose={() => setDialog(null)}
        >
          <View style={s.dialogOverlay}>
            <View style={s.dialogCard}>
              <View style={s.dialogIcon}>
                <Text style={s.dialogIconText}>✦</Text>
              </View>
              <Text style={s.dialogTitle}>{dialog.title}</Text>
              {dialog.message ? (
                <Text style={s.dialogMessage}>{dialog.message}</Text>
              ) : null}
              <View style={s.dialogActions}>
                {dialog.buttons.map((button, index) => {
                  const cancel = button.style === "cancel";
                  return (
                    <TouchableOpacity
                      key={`${button.text}-${index}`}
                      style={[s.dialogButton, cancel && s.dialogCancelButton]}
                      onPress={() => closeDialog(button)}
                      accessibilityRole="button"
                    >
                      <Text
                        style={[
                          s.dialogButtonText,
                          cancel && s.dialogCancelText,
                        ]}
                      >
                        {button.text}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  ringCenter: { position: "absolute", alignItems: "center" },
  ringPercent: { fontSize: 24, fontWeight: "800" },
  ringCaption: { fontSize: 9, marginTop: 1 },
});

function makeStyles(c) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.background, paddingBottom: 32 },
    sessionScreen: {
      paddingBottom: 0,
      overflow: "hidden",
      backgroundColor: c.background,
    },
    sessionPageBody: { flex: 1 },
    sessionContent: {
      flex: 1,
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 22,
      paddingBottom: 26,
      zIndex: 1,
    },
    sessionHeader: {
      width: "100%",
      minHeight: 40,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    sessionClose: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 14,
      backgroundColor: c.card,
    },
    sessionCloseText: { color: c.ink, fontSize: 28, lineHeight: 32 },
    sessionHeaderTitle: { color: c.ink, fontSize: 15, fontWeight: "800" },
    sessionHeaderSpacer: { width: 40 },
    sessionArtworkWrap: {
      width: "100%",
      height: 170,
      alignItems: "center",
      justifyContent: "center",
    },
    sessionArtwork: { width: 255, height: 180 },
    sessionGoalPill: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 17,
      paddingVertical: 9,
      borderRadius: 22,
      backgroundColor: c.soft,
    },
    sessionGoalIcon: { color: c.primary, fontSize: 18, fontWeight: "800", marginRight: 8 },
    sessionGoalText: { color: c.ink, fontSize: 13, fontWeight: "700" },
    sessionActions: {
      width: "100%",
      flexDirection: "row",
      gap: 12,
    },
    sessionPauseButton: {
      flex: 1,
      minHeight: 54,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 27,
      backgroundColor: c.primary,
    },
    sessionPauseText: { color: c.card, fontSize: 14, fontWeight: "800" },
    sessionEndButton: {
      flex: 1,
      minHeight: 54,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 27,
      borderWidth: 1.5,
      borderColor: c.primary,
      backgroundColor: c.card,
    },
    sessionEndText: { color: c.ink, fontSize: 14, fontWeight: "800" },
    sessionEncouragement: {
      width: "100%",
      minHeight: 70,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 20,
      backgroundColor: c.accent,
    },
    sessionEncouragementIcon: { fontSize: 23, marginRight: 12 },
    sessionEncouragementText: {
      color: c.ink,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: "700",
    },
    sessionWaves: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 0,
    },
    settingsTopBar: {
      minHeight: 76,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 24,
      backgroundColor: c.background,
    },
    settingsTitle: { color: c.ink, fontSize: 24, fontWeight: "800" },
    settingsBell: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 14,
      backgroundColor: c.card,
    },
    settingsBellText: { fontSize: 18 },
    topBar: {
      minHeight: 76,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 18,
      paddingTop: 30,
      backgroundColor: c.header,
    },
    brandLogo: {
      width: 48,
      height: 48,
      borderRadius: 16,
      backgroundColor: "#EAE6FF",
    },
    brandCopy: { flex: 1, marginLeft: 11 },
    brandName: { color: "#FFFFFF", fontSize: 18, fontWeight: "800" },
    brandTagline: { color: "#D4D9F4", fontSize: 10, marginTop: 2 },
    pageHeader: { backgroundColor: c.header, paddingHorizontal: 20, paddingBottom: 18 },
    pageTitle: { color: "#FFFFFF", fontSize: 25, fontWeight: "800" },
    pageSubtitle: { color: "#D4D9F4", fontSize: 12, marginTop: 4 },
    pageBody: { flex: 1 },
    scrollContent: { padding: 15, paddingBottom: 120 },
    focusCard: {
      backgroundColor: c.header,
      paddingHorizontal: 16,
      paddingVertical: 18,
      borderRadius: 22,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 12,
    },
    focusCardCopy: { flex: 1, paddingRight: 6 },
    focusEyebrow: { color: "#D4D9F4", fontSize: 9, fontWeight: "800", letterSpacing: 0.8 },
    focusTime: { color: "#FFFFFF", fontSize: 31, fontWeight: "800", marginTop: 7 },
    focusGoalText: { color: "#D4D9F4", fontSize: 11, marginTop: 2 },
    focusPermissionLink: { color: "#F2C45E", fontSize: 11, fontWeight: "700", marginTop: 10 },
    goalCard: {
      backgroundColor: c.card,
      borderRadius: 17,
      padding: 13,
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 12,
      borderWidth: 1,
      borderColor: c.border,
    },
    goalIcon: {
      width: 42,
      height: 42,
      borderRadius: 14,
      backgroundColor: c.soft,
      justifyContent: "center",
      alignItems: "center",
    },
    goalEmoji: { fontSize: 21 },
    goalCopy: { flex: 1, marginLeft: 11 },
    goalValue: { color: c.ink, fontSize: 15, fontWeight: "800", marginTop: 3 },
    goalPercent: { color: c.success, fontSize: 12, fontWeight: "800", marginRight: 8 },
    chevron: { color: c.muted, fontSize: 24 },
    card: {
      backgroundColor: c.card,
      borderRadius: 19,
      padding: 14,
      marginBottom: 12,
      borderWidth: 1,
      borderColor: c.border,
      shadowColor: "#20264F",
      shadowOpacity: 0.045,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 1,
    },
    sectionHeadingRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 11,
    },
    sectionHeadingCopy: { flex: 1, marginLeft: 10 },
    sectionIcon: {
      width: 38,
      height: 38,
      borderRadius: 13,
      backgroundColor: c.soft,
      justifyContent: "center",
      alignItems: "center",
    },
    sectionEmoji: { fontSize: 19 },
    cardTitle: { color: c.ink, fontSize: 14, fontWeight: "800" },
    bodyBold: { color: c.ink, fontSize: 13, fontWeight: "700" },
    mutedSmall: { color: c.muted, fontSize: 10, lineHeight: 15, marginTop: 3 },
    mutedText: { color: c.muted, fontSize: 11, lineHeight: 17 },
    sessionChoices: { flexDirection: "row", gap: 8, marginTop: 14 },
    customSessionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 10,
    },
    customSessionLabel: { color: c.muted, fontSize: 11, fontWeight: "700" },
    customSessionInput: {
      minWidth: 62,
      paddingVertical: 8,
      paddingHorizontal: 9,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.background,
      color: c.ink,
      textAlign: "center",
      fontSize: 12,
      fontWeight: "800",
    },
    customSessionButton: {
      flex: 1,
      minHeight: 38,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 11,
      backgroundColor: c.primary,
    },
    customSessionButtonText: { color: c.card, fontSize: 11, fontWeight: "800" },
    durationButton: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 11,
      borderRadius: 13,
      backgroundColor: c.soft,
    },
    durationText: { color: c.primary, fontSize: 11, fontWeight: "800" },
    sessionClock: {
      color: c.ink,
      textAlign: "center",
      fontSize: 38,
      fontWeight: "800",
      marginTop: 12,
    },
    sessionButtons: { flexDirection: "row", gap: 10, marginTop: 12 },
    fullSessionLink: { alignSelf: "center", marginTop: 8, paddingVertical: 3 },
    primaryButton: {
      flex: 1,
      backgroundColor: c.primary,
      paddingVertical: 12,
      borderRadius: 13,
      alignItems: "center",
      marginTop: 10,
    },
    primaryButtonText: { color: c.background, fontSize: 12, fontWeight: "800" },
    secondaryButton: {
      flex: 1,
      backgroundColor: c.soft,
      paddingVertical: 12,
      borderRadius: 13,
      alignItems: "center",
      marginTop: 10,
    },
    secondaryButtonText: { color: c.ink, fontSize: 12, fontWeight: "800" },
    sectionTitle: { color: c.ink, fontSize: 16, fontWeight: "800" },
    linkText: { color: c.primary, fontSize: 11, fontWeight: "800" },
    usageRow: { flexDirection: "row", alignItems: "center", marginVertical: 6 },
    letter: {
      width: 38,
      height: 38,
      borderRadius: 13,
      backgroundColor: c.soft,
      justifyContent: "center",
      alignItems: "center",
    },
    letterText: { color: c.primary, fontSize: 16, fontWeight: "800" },
    appIconContainer: {
      width: 38,
      height: 38,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: c.soft,
      alignItems: "center",
      justifyContent: "center",
    },
    appIconImage: { width: 38, height: 38 },
    appIconFallback: { color: c.muted, fontSize: 18 },
    usageCopy: { flex: 1, marginHorizontal: 10 },
    track: { height: 5, borderRadius: 3, backgroundColor: c.soft, marginTop: 6 },
    fill: { height: 5, borderRadius: 3 },
    mindfulCard: {
      minHeight: 112,
      flexDirection: "row",
      alignItems: "center",
      overflow: "hidden",
      backgroundColor: c.accent,
      borderRadius: 19,
      marginBottom: 12,
      paddingLeft: 14,
    },
    mindfulCopy: { flex: 1, paddingVertical: 14 },
    eyebrow: { color: c.primary, fontSize: 8, fontWeight: "800", letterSpacing: 0.8 },
    mindfulTitle: { color: c.ink, fontSize: 13, fontWeight: "800", marginTop: 6 },
    mindfulSubtitle: { color: c.muted, fontSize: 9, lineHeight: 14, marginTop: 3 },
    mindfulImage: { width: 115, height: 115, alignSelf: "flex-end", marginLeft: -5 },
    weekPill: { backgroundColor: c.soft, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 10 },
    weekPillText: { color: c.primary, fontSize: 10, fontWeight: "800" },
    weekTotal: { color: c.ink, fontSize: 27, fontWeight: "800", marginTop: 2 },
    rangeChoices: {
      flexDirection: "row",
      backgroundColor: c.soft,
      borderRadius: 13,
      padding: 4,
      marginTop: 12,
    },
    rangeChoice: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 10 },
    rangeChoiceActive: { backgroundColor: c.primary },
    rangeChoiceText: { color: c.muted, fontSize: 11, fontWeight: "700" },
    rangeChoiceTextActive: { color: "#FFFFFF" },
    dateRangeRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 12,
    },
    dateChoice: {
      flex: 1,
      backgroundColor: c.background,
      padding: 10,
      borderRadius: 12,
    },
    dateChoiceLabel: { color: c.muted, fontSize: 8, fontWeight: "800", letterSpacing: 0.6 },
    dateChoiceValue: { color: c.ink, fontSize: 12, fontWeight: "700", marginTop: 4 },
    dateRangeSeparator: {
      color: c.muted,
      fontSize: 10,
      fontWeight: "800",
      marginHorizontal: 9,
    },
    validationText: { color: c.warning, fontSize: 10, lineHeight: 15, marginTop: 8 },
    changePill: {
      alignSelf: "flex-start",
      backgroundColor: c.soft,
      paddingHorizontal: 9,
      paddingVertical: 6,
      borderRadius: 10,
      marginTop: 9,
    },
    changePillDown: { backgroundColor: c.success + "18" },
    changePillUp: { backgroundColor: c.warning + "18" },
    changePillText: { fontSize: 10, fontWeight: "800" },
    changePillDownText: { color: c.success },
    changePillUpText: { color: c.warning },
    changePillNeutral: { color: c.muted, fontSize: 10, fontWeight: "700" },
    chartScrollContent: { flexGrow: 1 },
    selectedDayRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: c.soft,
      borderRadius: 13,
      paddingHorizontal: 12,
      paddingVertical: 9,
      marginTop: 12,
    },
    selectedDayCopy: { flex: 1 },
    selectedDayEyebrow: { color: c.muted, fontSize: 8, fontWeight: "800", letterSpacing: 0.7 },
    selectedDayDate: { color: c.ink, fontSize: 11, fontWeight: "700", marginTop: 3 },
    selectedDayTotal: { color: c.primary, fontSize: 16, fontWeight: "800" },
    selectedTrendDay: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 12,
    },
    selectedTrendDate: { color: c.muted, fontSize: 10, fontWeight: "700" },
    selectedTrendTotal: { color: c.primary, fontSize: 12, fontWeight: "800" },
    graphStatus: {
      minHeight: 116,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 16,
    },
    graphStatusText: { color: c.muted, fontSize: 11, fontWeight: "700" },
    barChart: {
      height: 116,
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "space-around",
      marginTop: 16,
      gap: 8,
    },
    barChartWide: { justifyContent: "flex-start", gap: 0 },
    barColumn: {
      flex: 1,
      alignItems: "center",
      justifyContent: "flex-end",
      height: "100%",
      paddingHorizontal: 3,
    },
    barColumnWide: { flex: 0, width: 30, paddingHorizontal: 0 },
    bar: { width: 18, minHeight: 7, borderRadius: 6 },
    chartLabel: { color: c.muted, fontSize: 9, marginTop: 7 },
    compareDateRow: { flexDirection: "row", alignItems: "center", marginBottom: 12 },
    compareDateButton: { flex: 1, backgroundColor: c.background, padding: 10, borderRadius: 12 },
    compareColumns: { flexDirection: "row", gap: 8 },
    compareColumn: {
      flex: 1,
      minWidth: 0,
      backgroundColor: c.background,
      borderRadius: 13,
      padding: 10,
    },
    compareDayTitle: { color: c.muted, fontSize: 10, fontWeight: "700" },
    compareTotal: { color: c.ink, fontSize: 18, fontWeight: "800", marginTop: 5, marginBottom: 7 },
    compareAppRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 5 },
    compareAppName: { flex: 1, color: c.ink, fontSize: 9, marginRight: 3 },
    compareAppTime: { color: c.muted, fontSize: 9, fontWeight: "700" },
    compareResult: { fontSize: 11, fontWeight: "800", textAlign: "center", marginTop: 13 },
    compareResultNeutral: { color: c.muted, fontSize: 10, textAlign: "center", marginTop: 13 },
    datePickerOverlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 30,
      backgroundColor: "rgba(10,12,25,0.45)",
      justifyContent: "center",
      padding: 20,
    },
    scheduleDatePickerOverlay: { zIndex: 80, elevation: 80 },
    datePickerCard: { backgroundColor: c.card, borderRadius: 20, padding: 12, alignItems: "center" },
    datePickerDone: {
      backgroundColor: c.primary,
      borderRadius: 12,
      paddingVertical: 11,
      alignItems: "center",
      width: "100%",
      marginTop: 8,
    },
    datePickerDoneText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
    goalPill: { backgroundColor: c.soft, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 5 },
    goalPillText: { color: c.success, fontSize: 9, fontWeight: "700" },
    chartLabels: { flexDirection: "row", justifyContent: "space-between", marginTop: -4 },
    goalSummaryCard: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.card,
      borderRadius: 19,
      padding: 12,
      borderWidth: 1,
      borderColor: c.border,
    },
    goalSummaryCopy: { flex: 1, marginLeft: 12 },
    limitsSearchHeader: {
      paddingHorizontal: 15,
      paddingTop: 30,
      paddingBottom: 10,
      backgroundColor: c.background,
    },
    limitsBody: { flex: 1, paddingHorizontal: 15, paddingTop: 4 },
    searchBox: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 15,
      paddingHorizontal: 13,
    },
    searchIcon: { color: c.primary, fontSize: 24, marginRight: 8 },
    searchInput: { flex: 1, color: c.ink, fontSize: 13, paddingVertical: 10 },
    searchClear: { color: c.muted, fontSize: 21, paddingHorizontal: 4 },
    segment: {
      flexDirection: "row",
      backgroundColor: c.soft,
      padding: 4,
      borderRadius: 14,
      marginTop: 11,
    },
    segmentButton: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 11 },
    segmentButtonActive: { backgroundColor: c.primary },
    segmentText: { color: c.ink, fontSize: 11, fontWeight: "700" },
    segmentTextActive: { color: c.background },
    addWordBox: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.card,
      borderRadius: 14,
      paddingLeft: 12,
      paddingRight: 5,
      marginTop: 10,
      borderWidth: 1,
      borderColor: c.border,
    },
    addWordInput: { flex: 1, color: c.ink, paddingVertical: 11, fontSize: 12 },
    addButton: {
      width: 36,
      height: 36,
      borderRadius: 11,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    addButtonText: { color: c.background, fontSize: 24 },
    timedTermButton: { alignSelf: "flex-end", marginTop: 7, paddingVertical: 5, paddingHorizontal: 2 },
    timedTermText: { color: c.primary, fontSize: 11, fontWeight: "700" },
    limitsListHeading: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 12,
      marginBottom: 7,
    },
    sortPill: { paddingHorizontal: 10, paddingVertical: 6, backgroundColor: c.soft, borderRadius: 10 },
    sortPillText: { color: c.primary, fontSize: 10, fontWeight: "800" },
    limitsList: { paddingBottom: 112 },
    appCard: {
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 17,
      padding: 12,
      marginBottom: 10,
    },
    appCardHeader: { flexDirection: "row", alignItems: "center" },
    appCopy: { flex: 1, marginLeft: 10, marginRight: 8 },
    lockBadge: { fontSize: 14 },
    options: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 11 },
    option: { backgroundColor: c.soft, paddingVertical: 7, paddingHorizontal: 9, borderRadius: 11 },
    optionSelected: { backgroundColor: c.primary },
    optionLocked: { opacity: 0.5 },
    optionText: { color: c.ink, fontSize: 9, fontWeight: "700" },
    optionTextSelected: { color: c.background },
    lockText: { color: c.warning, fontSize: 10, fontWeight: "700", marginTop: 9 },
    removeText: { color: "#C34D5A", fontSize: 11, fontWeight: "700", marginTop: 9 },
    emptyCard: { alignItems: "center", backgroundColor: c.card, padding: 20, borderRadius: 16 },
    settingsContent: { padding: 15, paddingBottom: 130 },
    profileCard: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.card,
      borderRadius: 18,
      padding: 13,
      marginBottom: 15,
      borderWidth: 1,
      borderColor: c.border,
    },
    profileImage: { width: 48, height: 48, borderRadius: 16, backgroundColor: c.accent },
    profileCopy: { flex: 1, marginLeft: 11 },
    profileStatus: { color: c.muted, fontSize: 10, marginTop: 5 },
    onlineDot: { color: c.success },
    sectionEyebrow: {
      color: c.muted,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 1,
      marginLeft: 3,
      marginBottom: 8,
      marginTop: 4,
    },
    settingRow: { flexDirection: "row", alignItems: "center", paddingVertical: 9 },
    settingIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      backgroundColor: c.soft,
      alignItems: "center",
      justifyContent: "center",
    },
    settingIconText: { color: c.primary, fontSize: 16 },
    settingCopy: { flex: 1, marginHorizontal: 9 },
    settingValue: { alignItems: "flex-end" },
    settingValueText: { color: c.primary, fontSize: 11, fontWeight: "700" },
    scheduleBadge: { color: c.primary, fontSize: 10, fontWeight: "700" },
    input: {
      color: c.ink,
      backgroundColor: c.background,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 11,
      paddingVertical: 10,
      fontSize: 12,
      marginTop: 8,
    },
    messageInput: { minHeight: 84, textAlignVertical: "top" },
    blockPhotoPreview: {
      width: "100%",
      height: 126,
      borderRadius: 14,
      marginTop: 10,
      backgroundColor: c.accent,
    },
    previewButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      marginTop: 10,
      borderRadius: 13,
      backgroundColor: c.soft,
    },
    previewButtonText: { color: c.primary, fontSize: 12, fontWeight: "800" },
    moreRow: { minHeight: 46, flexDirection: "row", alignItems: "center" },
    moreIcon: { width: 34, color: c.ink, fontSize: 19, fontWeight: "700" },
    moreLabel: { flex: 1, color: c.ink, fontSize: 12, fontWeight: "700" },
    previewOverlay: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 60,
      elevation: 60,
      paddingHorizontal: 20,
      paddingTop: 36,
      paddingBottom: 28,
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: c.background,
    },
    previewHeader: {
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    previewHeaderTitle: { color: c.ink, fontSize: 16, fontWeight: "800" },
    previewCard: {
      width: "100%",
      alignItems: "center",
      justifyContent: "center",
      padding: 20,
      borderRadius: 24,
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.border,
    },
    previewArtwork: { width: 230, height: 220, marginBottom: 14 },
    previewMessage: {
      color: c.ink,
      fontSize: 20,
      fontWeight: "800",
      textAlign: "center",
      lineHeight: 28,
    },
    previewHint: {
      color: c.muted,
      fontSize: 11,
      lineHeight: 17,
      textAlign: "center",
      marginTop: 12,
    },
    previewDoneButton: {
      width: "100%",
      minHeight: 50,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 16,
      backgroundColor: c.primary,
    },
    previewDoneText: { color: c.card, fontSize: 13, fontWeight: "800" },
    timeFields: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
    timeInput: { minWidth: 76, flexGrow: 0, textAlign: "center", fontWeight: "800", marginTop: 0 },
    timeSeparator: { color: c.muted, fontSize: 11 },
    timeHint: { color: c.muted, fontSize: 9, flex: 1 },
    divider: { height: 1, backgroundColor: c.border, marginVertical: 9 },
    strictNote: { color: c.muted, fontSize: 10, lineHeight: 15, marginTop: 3 },
    themeChoices: { flexDirection: "row", gap: 8, marginTop: 12 },
    themeChoice: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: c.soft,
    },
    themeChoiceActive: { backgroundColor: c.primary },
    themeChoiceText: { color: c.ink, fontSize: 11, fontWeight: "700" },
    themeChoiceTextActive: { color: c.background },
    logoPreview: { width: 38, height: 38, borderRadius: 12, backgroundColor: c.accent },
    inlineAction: { paddingHorizontal: 10, paddingVertical: 7, backgroundColor: c.soft, borderRadius: 10 },
    inlineActionText: { color: c.primary, fontSize: 10, fontWeight: "800" },
    removePinButton: { alignSelf: "center", paddingVertical: 8, marginTop: 4 },
    bottomNav: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      minHeight: 74,
      flexDirection: "row",
      backgroundColor: c.nav,
      borderTopWidth: 1,
      borderTopColor: c.border,
      paddingTop: 8,
      paddingBottom: 30,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
    },
    dialogOverlay: {
      flex: 1,
      width: "100%",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
      backgroundColor: "rgba(10,12,28,0.58)",
    },
    dialogCard: {
      width: "100%",
      maxWidth: 360,
      alignItems: "center",
      paddingHorizontal: 22,
      paddingTop: 23,
      paddingBottom: 20,
      borderRadius: 25,
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.border,
      shadowColor: "#111426",
      shadowOpacity: 0.2,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 12 },
      elevation: 12,
    },
    dialogIcon: {
      width: 46,
      height: 46,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.soft,
      marginBottom: 13,
    },
    dialogIconText: { color: c.primary, fontSize: 24, fontWeight: "800" },
    dialogTitle: {
      color: c.ink,
      fontSize: 18,
      fontWeight: "800",
      textAlign: "center",
    },
    dialogMessage: {
      color: c.muted,
      fontSize: 13,
      lineHeight: 20,
      textAlign: "center",
      marginTop: 9,
    },
    dialogActions: {
      width: "100%",
      flexDirection: "row",
      gap: 10,
      marginTop: 21,
    },
    dialogButton: {
      flex: 1,
      minHeight: 46,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 14,
      paddingHorizontal: 10,
      backgroundColor: c.primary,
    },
    dialogCancelButton: { backgroundColor: c.soft },
    dialogButtonText: {
      color: c.card,
      fontSize: 12,
      fontWeight: "800",
      textAlign: "center",
    },
    dialogCancelText: { color: c.ink },
    customRuleOverlay: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 70,
      elevation: 70,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
      backgroundColor: "rgba(10,12,28,0.62)",
    },
    customRuleCard: {
      width: "100%",
      maxWidth: 420,
      padding: 20,
      borderRadius: 24,
      backgroundColor: c.card,
    },
    customRuleTitle: { color: c.ink, fontSize: 19, fontWeight: "800" },
    customRuleSubtitle: { color: c.muted, fontSize: 12, marginTop: 4 },
    customRuleLabel: { color: c.ink, fontSize: 11, fontWeight: "700", marginTop: 15 },
    untilPickerRow: { flexDirection: "row", gap: 10, marginTop: 9 },
    untilPickerButton: {
      flex: 1,
      paddingVertical: 11,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: c.soft,
    },
    untilPickerLabel: { color: c.muted, fontSize: 9, fontWeight: "800" },
    untilPickerValue: { color: c.ink, fontSize: 13, fontWeight: "800", marginTop: 4 },
    customPeriodChoices: { flexDirection: "row", gap: 8, marginTop: 8 },
    customPeriodChoice: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: c.soft,
    },
    customPeriodChoiceActive: { backgroundColor: c.primary },
    customPeriodText: { color: c.ink, fontSize: 10, fontWeight: "700" },
    customPeriodTextActive: { color: c.card },
    customIntervalRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 5,
    },
    customExpiryRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 8,
    },
    customIntervalInput: { width: 68, textAlign: "center" },
    customUnitRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
    customUnitInput: { flex: 1 },
    customUnitButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 46,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: c.soft,
    },
    customRuleHint: { color: c.muted, fontSize: 10, lineHeight: 15, marginTop: 10 },
    customRuleError: { color: "#C34D5A", fontSize: 11, fontWeight: "700", marginTop: 9 },
    customRuleActions: { flexDirection: "row", gap: 10, marginTop: 18 },
    customRuleCancel: {
      flex: 1,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 13,
      backgroundColor: c.soft,
    },
    customRuleCancelText: { color: c.ink, fontSize: 12, fontWeight: "800" },
    customRuleSave: {
      flex: 1,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 13,
      backgroundColor: c.primary,
    },
    customRuleSaveText: { color: c.card, fontSize: 12, fontWeight: "800" },
    exitPromptOverlay: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 90,
      elevation: 90,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 22,
      backgroundColor: "rgba(10,12,28,0.68)",
    },
    exitPromptCard: {
      width: "100%",
      maxWidth: 380,
      padding: 22,
      borderRadius: 24,
      backgroundColor: c.card,
    },
    exitPromptTitle: { color: c.ink, fontSize: 19, fontWeight: "800", textAlign: "center" },
    exitPromptMessage: {
      color: c.muted,
      fontSize: 12,
      lineHeight: 18,
      textAlign: "center",
      marginTop: 8,
    },
    exitPromptError: { color: "#C34D5A", fontSize: 11, marginTop: 6 },
    exitPromptActions: { flexDirection: "row", gap: 10, marginTop: 17 },
    exitPromptStay: {
      flex: 1,
      minHeight: 46,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 13,
      backgroundColor: c.soft,
    },
    exitPromptStayText: { color: c.ink, fontSize: 11, fontWeight: "800" },
    exitPromptEnd: {
      flex: 1,
      minHeight: 46,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 13,
      backgroundColor: c.primary,
    },
    exitPromptEndText: { color: c.card, fontSize: 11, fontWeight: "800" },
    navItem: { flex: 1, alignItems: "center", gap: 2 },
    navIcon: { fontSize: 20 },
    navIconInactive: { opacity: 0.45 },
    navLabel: { color: c.muted, fontSize: 9 },
    navLabelActive: { color: c.primary, fontWeight: "800" },
  });
}

export default App;
