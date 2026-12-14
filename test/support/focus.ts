// What the platform's focus is asked for, in tests where no platform answers.
import {View} from 'react-native';

/** Records, by testID or label, each view that asks the platform for focus. */
export function askedFocus(): string[] {
  const asked: string[] = [];
  // The jest preset's View is a class standing in for the host view a ref reaches.
  (View.prototype as unknown as {requestTVFocus: () => void}).requestTVFocus = function (this: {
    props: Record<string, unknown>;
  }) {
    asked.push(String(this.props.testID ?? this.props.accessibilityLabel));
  };
  return asked;
}

type Node = {props: Record<string, unknown>; parent: Node | null};

/** The row that keeps Left and Right from leaving past el's row's ends: the nearest trapping both. */
export function trappingRow(el: Node): Node | undefined {
  for (let n = el.parent; n; n = n.parent)
    if (n.props.trapFocusLeft && n.props.trapFocusRight) return n;
  return undefined;
}
