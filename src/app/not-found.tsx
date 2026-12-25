import NotFoundInApp from "./(app)/not-found";

/** An address the app does not have: no layout brings a <main> here. */
export default function NotFound() {
  return (
    <main>
      <NotFoundInApp />
    </main>
  );
}
