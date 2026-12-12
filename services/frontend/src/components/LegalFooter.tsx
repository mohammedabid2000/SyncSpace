import { Link } from "react-router";

/** Privacy Policy and Terms of Service links for the signed-in pages. */
function LegalFooter() {
  return (
    <footer className="mx-auto flex max-w-6xl flex-wrap gap-6 px-4 py-8 text-sm text-muted-foreground md:px-6">
      <Link to="/privacy" className="transition-colors duration-150 hover:text-secondary">Privacy Policy</Link>
      <Link to="/terms" className="transition-colors duration-150 hover:text-secondary">Terms of Service</Link>
    </footer>
  );
}

export default LegalFooter;
