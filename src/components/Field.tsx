export function Field({
  label,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="mb-4 block">
      <span className="mb-1.5 block font-sans text-sm text-slate">{label}</span>
      <input
        {...props}
        className="w-full rounded-md border border-line bg-white px-3.5 py-2.5 font-sans text-ink placeholder:text-slate-light focus-visible:border-accent"
      />
    </label>
  );
}
