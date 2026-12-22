// Fire along the foot of a hand card that can be played right now as a backward 10. It is drawn behind the number (App.css
// .card-flames), so the card stays readable, and the card's label says the same in words.
export function CardFlames(): JSX.Element {
  return (
    <svg className="card-flames" viewBox="0 0 70 60" preserveAspectRatio="none" aria-hidden="true" data-testid="card-flames">
      <path className="flame flame-back" d="M0 60V30C5 34 8 24 6 12C15 19 18 27 19 33C24 26 25 12 21 0C33 9 37 21 37 31C42 25 44 16 42 7C51 14 54 24 54 33C59 29 62 21 61 12C67 19 70 27 70 34V60Z" />
      <path className="flame flame-mid" d="M0 60V44C5 45 9 38 9 29C16 34 19 40 20 46C26 40 29 29 27 19C36 26 40 36 40 45C45 41 48 34 47 26C54 32 57 39 57 46C62 43 65 38 65 32C68 36 70 41 70 46V60Z" />
      <path className="flame flame-front" d="M3 60C3 52 9 50 11 43C17 48 18 54 18 60ZM24 60C24 51 31 47 32 37C40 44 42 52 41 60ZM47 60C47 53 52 50 53 44C59 49 60 54 60 60Z" />
    </svg>
  );
}
