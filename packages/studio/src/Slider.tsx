export function Slider({
  label,
  value,
  onChange,
  min = -100,
  max = 100,
  step = 1,
  reset = 0,
  unit = '',
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  reset?: number;
  unit?: string;
}) {
  const text = +value.toFixed(2) + unit;
  return (
    <label className="lr-slider" onDoubleClick={() => onChange(reset)}>
      <span>{label}</span>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={text}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.valueAsNumber)}
        style={{ backgroundSize: ((value - min) / (max - min)) * 100 + '% 3px,100% 3px' }}
      />
      <output>{text}</output>
    </label>
  );
}
