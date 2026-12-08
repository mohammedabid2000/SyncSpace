import { Link } from "react-router";
import AppNav from "../components/AppNav";
import Card from "../components/Card";

export default function Messages() {
  return (
    <div className="min-h-screen">
      <AppNav />
      <main className="mx-auto max-w-6xl px-4 py-8 md:px-6">
        <h1 className="text-[32px] font-medium text-secondary">Messages</h1>
        <Card className="mt-6 p-6">
          <p className="text-muted-foreground">Direct messaging is unavailable. You can chat with other participants inside a room.</p>
          <Link to="/rooms" className="mt-4 inline-block font-medium text-secondary underline underline-offset-4">
            Browse rooms
          </Link>
        </Card>
      </main>
    </div>
  );
}
