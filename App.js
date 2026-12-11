import { useEffect, useState } from "react";
import {
  AppState,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import Blocker from "./modules/app-blocker";

const OPTIONS = [
  { label: "Block", min: 0, per: "day" },
  { label: "5 min/hour", min: 5, per: "hour" },
  { label: "10 min/hour", min: 10, per: "hour" },
  { label: "30 min/day", min: 30, per: "day" },
  { label: "60 min/day", min: 60, per: "day" },
];

const read = () => {
  const c = Blocker.getConfig();
  return {
    ...c,
    rules: JSON.parse(c.rules),
    ruleLocks: JSON.parse(c.ruleLocks),
    wordLocks: JSON.parse(c.wordLocks),
    on: Blocker.isEnabled(),
    admin: Blocker.isAdmin(),
  };
};

export default function App() {
  const [cfg, setCfg] = useState(read);
  const [apps, setApps] = useState([]);
  const [tab, setTab] = useState("Apps");
  const [text, setText] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    Blocker.getApps().then(setApps);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setNow(Date.now());
        setCfg(read());
      }
    });
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, []);

  const setRule = (id, rule) => {
    if (cfg.ruleLocks[id] > now) return;
    Blocker.setRule(id, rule ? JSON.stringify(rule) : "");
    setCfg(read());
  };

  const addWord = () => {
    const w = text
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(www\.)?/, "")
      .replace(/\/$/, "");
    if (w.length >= 3) {
      Blocker.addWord(w);
      setCfg(read());
    }
    setText("");
  };

  const removeWord = (word) => {
    if (cfg.wordLocks[word] > now) return;
    Blocker.removeWord(word);
    setCfg(read());
  };

  const pickImage = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.7,
    });
    if (!r.canceled) {
      Blocker.setImage(r.assets[0].uri);
      setCfg({ ...cfg, hasImage: true });
    }
  };

  const button = (label, onPress) => (
    <TouchableOpacity style={s.gold} onPress={onPress}>
      <Text style={s.bold}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={s.screen}>
      <View style={s.head}>
        <Text style={s.title}>Set your limits</Text>
        {!cfg.on &&
          button("Enable accessibility", () => Blocker.openSettings())}
        {!cfg.admin &&
          button("Enable uninstall protection", () => Blocker.enableAdmin())}
        {button(cfg.hasImage ? "Change photo" : "Choose photo", pickImage)}
      </View>
      <View style={s.line}>
        {["Apps", "Blocked terms"].map((t) => (
          <Text
            key={t}
            style={[s.chip, tab === t && s.chipOn]}
            onPress={() => setTab(t)}
          >
            {t}
          </Text>
        ))}
      </View>
      {tab === "Blocked terms" && (
        <TextInput
          style={s.row}
          placeholder="Enter a term or website, then press Enter"
          placeholderTextColor="#6B7394"
          autoCapitalize="none"
          value={text}
          onChangeText={setText}
          onSubmitEditing={addWord}
        />
      )}
      <FlatList
        data={
          tab === "Apps" ? apps : cfg.words.map((w) => ({ id: w, name: w }))
        }
        keyExtractor={(i) => i.id}
        contentContainerStyle={{ paddingBottom: 48 }}
        renderItem={({ item }) => (
          <View style={s.row}>
            <Text style={s.bold}>{item.name}</Text>
            {tab === "Apps" ? (
              <>
                <View style={s.line}>
                  {OPTIONS.map((o) => {
                    const picked =
                      cfg.rules[item.id]?.min === o.min &&
                      cfg.rules[item.id]?.per === o.per;
                    const itemLocked = cfg.ruleLocks[item.id] > now;
                    return (
                      <Text
                        key={o.label}
                        style={[
                          s.chip,
                          picked && s.chipOn,
                          itemLocked && s.chipLocked,
                        ]}
                        onPress={() => !itemLocked && setRule(item.id, o)}
                      >
                        {o.label}
                      </Text>
                    );
                  })}
                </View>
                {cfg.ruleLocks[item.id] > now ? (
                  <Text style={s.lockNote}>🔒 Locked until 6:00 AM</Text>
                ) : (
                  cfg.rules[item.id] && (
                    <Text
                      style={s.remove}
                      onPress={() => setRule(item.id, null)}
                    >
                      Clear limit
                    </Text>
                  )
                )}
              </>
            ) : (
              cfg.wordLocks[item.id] > now ? (
                <Text style={s.lockNote}>🔒 Locked until 6:00 AM</Text>
              ) : (
                <Text
                  style={s.remove}
                  onPress={() => removeWord(item.id)}
                >
                  Remove
                </Text>
              )
            )}
          </View>
        )}
      />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#EEF1FB" },
  head: {
    backgroundColor: "#24305E",
    padding: 20,
    paddingTop: 56,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  title: { color: "#fff", fontSize: 24, fontWeight: "700" },
  gold: {
    backgroundColor: "#F2A007",
    padding: 11,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 10,
  },
  bold: { color: "#24305E", fontWeight: "700" },
  line: { flexDirection: "row", flexWrap: "wrap", gap: 6, margin: 8 },
  chip: {
    color: "#24305E",
    backgroundColor: "#DDE2F5",
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    overflow: "hidden",
  },
  chipOn: { color: "#fff", backgroundColor: "#24305E" },
  chipLocked: { opacity: 0.55 },
  row: {
    backgroundColor: "#fff",
    color: "#24305E",
    marginHorizontal: 14,
    marginBottom: 8,
    padding: 12,
    borderRadius: 12,
  },
  remove: { color: "#C0392B", marginTop: 6, marginLeft: 8 },
  lockNote: { color: "#6B7394", marginTop: 6, marginLeft: 8 },
});
