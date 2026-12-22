import { useStore } from '../lib/store';
import { modelName } from '../lib/util';

/** <option>s for a model <select>: "always newest" aliases, current models, older ones. */
export function ModelOptions({ value, aliases = true }: { value?: string; aliases?: boolean }) {
  const models = useStore((s) => s.models);
  const al = models.filter((m) => m.alias), cur = models.filter((m) => !m.alias && !m.legacy), old = models.filter((m) => m.legacy);
  return (
    <>
      {value && !models.some((m) => m.value === value) && <option value={value}>{modelName(value)}</option>}
      {aliases && al.length > 0 && <optgroup label="Always the newest">{al.map((m) => <option key={m.value} value={m.value}>{modelName(m.value)}</option>)}</optgroup>}
      <optgroup label="Models">{cur.map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}</optgroup>
      {old.length > 0 && <optgroup label="Older">{old.map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}</optgroup>}
    </>
  );
}
