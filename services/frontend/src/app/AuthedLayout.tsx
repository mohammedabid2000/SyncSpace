import { Outlet } from "react-router";
import { SocialProvider } from "../social/SocialProvider";

/**
 * Wraps every signed-in page in the social state (friends, conversations), so
 * that state outlives navigation between Home, Friends and Messages instead of
 * being rebuilt on each one.
 */
export default function AuthedLayout() {
  return (
    <SocialProvider>
      <Outlet />
    </SocialProvider>
  );
}
