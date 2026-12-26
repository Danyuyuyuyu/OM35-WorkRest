namespace OM35.Core;

public readonly record struct Selection(int Top, int Left, int Bottom, int Right)
{
    public int Width => Right - Left + 1;
    public int Height => Bottom - Top + 1;
    public static Selection At(int day, int slot) => new(day, slot, day, slot);
    public static Selection Between(int d, int t, int day, int slot) =>
        new(Math.Min(d, day), Math.Min(t, slot), Math.Max(d, day), Math.Max(t, slot));

    public bool Single => Width == 1 && Height == 1;
    public bool Contains(int day, int slot) => day >= Top && day <= Bottom && slot >= Left && slot <= Right;
    public bool Complete(Person p) => Left >= 0 && Right < 48 && Top >= 1 && Bottom <= p.EndDay &&
        Width > 0 && Height > 0 && p.OnBoard(Top, Left) && p.OnBoard(Bottom, Right);

    public Selection Extend(int day, int slot)
    {
        int vertical = Math.Max(0, Math.Max(day - Bottom, Top - day));
        int horizontal = Math.Max(0, Math.Max(slot - Right, Left - slot));
        return vertical >= horizontal
            ? this with { Top = Math.Min(Top, day), Bottom = Math.Max(Bottom, day) }
            : this with { Left = Math.Min(Left, slot), Right = Math.Max(Right, slot) };
    }
}
