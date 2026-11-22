export function AuthShell({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-screen grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="hidden flex-col justify-between bg-ink px-14 py-16 text-paper lg:flex">
        <p className="font-sans text-sm text-paper/60">Restaurant Platform</p>
        <div>
          <p className="mb-4 font-sans text-sm text-paper/50">
            Order. Track. Run the floor.
          </p>
          <h1 className="max-w-md font-display text-5xl italic leading-[1.05] text-paper">
            One ticket rail for every table, every order, every branch.
          </h1>
        </div>
        <ul className="space-y-3 font-sans text-sm text-paper/70">
          <li className="border-t border-paper/15 pt-3">Guest ordering, no app required</li>
          <li className="border-t border-paper/15 pt-3">Real-time kitchen and floor updates</li>
          <li className="border-t border-paper/15 pt-3">One account, isolated per restaurant</li>
        </ul>
      </div>

      <div className="flex flex-col justify-center px-6 py-16 sm:px-12 lg:px-16">
        <div className="mx-auto w-full max-w-sm">
          <p className="mb-2 font-sans text-sm text-slate">{eyebrow}</p>
          <h2 className="mb-8 font-display text-3xl text-ink">{title}</h2>
          {children}
        </div>
      </div>
    </div>
  );
}
