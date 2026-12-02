import { View, StyleSheet } from "react-native";

type Props = {
  total: number;    // number of pages in workflow
  current: number;  // 1-based: the page the user is on
  activeColor?: string;
  inactiveColor?: string;
};

export function ProgressBar({
  total,
  current,
  activeColor = "#2347E0",
  inactiveColor = "#E4E8F5",
}: Props) {
  return (
    <View
      style={styles.row}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 1, max: total, now: current }}
    >
      {Array.from({ length: total }, (_, i) => (
        <View
          key={i}
          style={[
            styles.segment,
            { backgroundColor: i < current ? activeColor : inactiveColor },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: 6,              
    paddingHorizontal: 16,
    marginBottom: 10, 
    marginTop: 10
  },
  segment: {
    flex: 1,         
    height: 4,
    borderRadius: 2,
  },
});