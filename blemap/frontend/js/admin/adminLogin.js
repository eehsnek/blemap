import { supabase } from "../supabase.js";

// Change this if your backend uses a different port.
const API_BASE_URL = "http://localhost:4000";

const loginForm = document.getElementById("admin-login-form");
const messageBox = document.getElementById("message-box");
const loginButton = document.getElementById("admin-login-btn");

function showMessage(message, type = "error") {
  messageBox.textContent = message;
  messageBox.style.color =
    type === "success" ? "green" : "red";
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const email = document.getElementById("admin-email").value.trim();
  const password = document.getElementById("admin-password").value;

  loginButton.disabled = true;
  loginButton.textContent = "Signing in...";
  showMessage("");

  try {
    // Step 1: Authenticate with Supabase.
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    });

    if (error) {
      throw new Error(error.message);
    }

    const accessToken = data.session?.access_token;

    if (!accessToken) {
      throw new Error("No access token received.");
    }

    // Step 2: Verify admin privileges through the backend.
    const response = await fetch(
      `${API_BASE_URL}/api/admin/submissions`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (response.status === 401 || response.status === 403) {
      await supabase.auth.signOut();
      throw new Error("Access denied. Admin privileges required.");
    }

    if (!response.ok) {
      throw new Error(
        `Admin verification failed (${response.status}).`
      );
    }

    showMessage("Login successful. Redirecting...", "success");

    window.location.href = "./admin.html";

  } catch (error) {
    console.error("Admin login error:", error);
    showMessage(error.message);
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = "Sign in";
  }
});