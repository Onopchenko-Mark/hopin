"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { Camera, UserCircle2 } from "lucide-react";
import toast from "react-hot-toast";
import { validateName } from "@/utils/sanitize";
import { useUserStore } from "@/stores/UserStore";
import Image from "next/image";
import { AVATAR_TYPES, avatarSrc, MAX_AVATAR_BYTES } from "@/lib/avatar";
import SupporterCrown from "@/components/SupporterCrown";
import Button from "@/components/buttons/Button";
import { setUnsavedChanges } from "@/lib/accountModal";
import { confirmDialog } from "@/lib/confirm";

interface FormData {
  name: string;
  email: string;
  avatar: File | string | null;
}

function UserAccount() {
  const { user, updateProfile, deleteAccount } = useUserStore();
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState<FormData>({
    name: "",
    email: "",
    avatar: null,
  });
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageLoadError, setImageLoadError] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(isEditing);

  // A changed name or a new picture is not thrown away without asking
  const unsaved =
    isEditing &&
    (formData.name !== (user?.name || "") || formData.avatar instanceof File);
  useEffect(() => {
    setUnsavedChanges(unsaved);
    return () => setUnsavedChanges(false);
  }, [unsaved]);

  // The button pressed goes away as the form opens or closes, so focus
  // moves to the name field, or back to "Edit profile"
  useEffect(() => {
    if (wasEditing.current === isEditing) return;
    wasEditing.current = isEditing;
    (isEditing ? nameField : editButton).current?.focus();
  }, [isEditing]);

  // Initialize form data when user changes or editing starts
  const initializeFormData = useCallback(() => {
    if (user) {
      setFormData({
        name: user.name || "",
        email: user.email || "",
        avatar: user.avatar || "",
      });
      setImagePreview(null);
      setImageLoadError(false);
      setNameError(null);
    }
  }, [user]);

  // Handle profile update
  const handleProfileUpdate = async (formElement: HTMLFormElement) => {
    if (!user) {
      toast.error("User data not available");
      return;
    }

    // Checked on submit only, so the field takes any input while typing
    const { name, error } = validateName(formData.name);
    setNameError(error);
    if (error) {
      // Once its message shows, so the field is read with the error
      setTimeout(() => nameField.current?.focus());
      return;
    }

    setIsSubmitting(true);
    try {
      // Create FormData from the form element
      const data = new FormData(formElement);
      data.set("name", name);

      // Handle avatar file properly
      if (formData.avatar instanceof File) {
        data.delete("avatar");
        data.append("avatar", formData.avatar);
      } else if (typeof formData.avatar === "string" && formData.avatar) {
        if (!data.get("avatar")) {
          data.append("avatar", formData.avatar);
        }
      } else {
        if (data.has("avatar") && !data.get("avatar")) {
          data.delete("avatar");
        }
      }

      await updateProfile(data);

      // Reset form state after successful update
      setImagePreview(null);
      setImageLoadError(false);
      resetFileInput();
      setIsEditing(false);
    } catch {
      // The store has logged the failure and shown a toast
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle file change for avatar upload
  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const problem = !AVATAR_TYPES.includes(file.type)
        ? "The picture must be a PNG, JPEG or WebP image"
        : file.size > MAX_AVATAR_BYTES
          ? "The picture must be 5 MB or smaller"
          : null;
      if (problem) {
        toast.error(problem);
        e.target.value = ""; // so the same file can be picked again
        return;
      }

      setFormData((prev) => ({ ...prev, avatar: file }));

      // Create image preview
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    },
    [],
  );

  // Handle image click for editing
  const handleImageClick = useCallback(() => {
    if (isEditing) {
      document.getElementById("avatar-upload")?.click();
    }
  }, [isEditing]);

  // Reset file input
  const resetFileInput = useCallback(() => {
    const fileInput = document.getElementById(
      "avatar-upload",
    ) as HTMLInputElement;
    if (fileInput) {
      fileInput.value = "";
    }
  }, []);

  // Handle edit mode toggle
  const handleEditToggle = useCallback(() => {
    if (isEditing) {
      // Cancel editing - reset form data
      initializeFormData();
      resetFileInput();
    } else {
      // Start editing - initialize form with current user data
      initializeFormData();
    }
    setIsEditing(!isEditing);
  }, [isEditing, initializeFormData, resetFileInput]);

  // Handle account deletion with confirmation
  const handleDeleteAccount = useCallback(async () => {
    const confirmed = await confirmDialog({
      title: "Delete your account?",
      message:
        "Your account, picture and destination are deleted and you are signed out everywhere. You leave your group: one you own passes to its longest-standing member, and a trip you are driving is cancelled. This cannot be undone.",
      confirmText: "Delete account",
      danger: true,
    });
    if (!confirmed) return;

    try {
      await deleteAccount();
    } catch {
      // The store has logged the failure and shown a toast
    }
  }, [deleteAccount]);

  const avatar = avatarSrc(user?.avatar);
  // A demo account cannot upload a picture
  const isDemo = !!user?.demoExpiresAt;
  const editAvatar = isEditing && !isDemo;

  // No user state
  if (!user) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <UserCircle2 className="w-16 h-16 text-gray-400 mx-auto mb-4" />
          <p className="text-gray-600">Please sign in to view your profile.</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="max-w-2xl pt-2">
        <div className="flex flex-col items-center md:flex-row md:items-start gap-6">
          {/* Avatar Section */}
          <div className="w-24 h-24 relative rounded-full overflow-hidden bg-gray-200 flex items-center justify-center">
            {editAvatar ? (
              <button
                type="button"
                aria-label="Change avatar"
                className="w-full h-full cursor-pointer relative flex items-center justify-center group"
                onClick={handleImageClick}
              >
                {imagePreview ? (
                  <Image
                    src={imagePreview}
                    alt="Avatar preview"
                    width={96}
                    height={96}
                    unoptimized
                    className="w-full h-full object-cover"
                  />
                ) : avatar && !imageLoadError ? (
                  <Image
                    src={avatar}
                    alt={`${user.name || "User"}'s avatar`}
                    width={96}
                    height={96}
                    unoptimized
                    className="w-full h-full object-cover opacity-70 group-hover:opacity-50 transition-opacity"
                    onError={() => setImageLoadError(true)}
                  />
                ) : (
                  <UserCircle2
                    className="w-full h-full text-gray-500"
                    strokeWidth={1}
                  />
                )}

                {/* Overlay */}
                <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center text-white text-xs opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity">
                  <Camera aria-hidden className="h-6 w-6 mb-1" />
                  <span>Click to change</span>
                </div>
              </button>
            ) : avatar && !imageLoadError ? (
              <Image
                src={avatar}
                alt={`${user.name || "User"}'s avatar`}
                width={96}
                height={96}
                unoptimized
                className="w-full h-full object-cover"
                onError={() => {
                  console.error("Error loading avatar image");
                  setImageLoadError(true);
                }}
              />
            ) : (
              <UserCircle2
                className="w-full h-full text-gray-500"
                strokeWidth={1}
              />
            )}
            {editAvatar && (
              <input
                id="avatar-upload"
                name="avatar"
                type="file"
                accept={AVATAR_TYPES.join(",")}
                className="hidden"
                onChange={handleFileChange}
              />
            )}
          </div>

          {/* Content Section */}
          <div className="flex-1 w-full">
            {isEditing ? (
              /* Edit Form */
              <div>
                <h3 className="text-xl font-semibold tracking-tight mb-4">
                  Edit profile
                </h3>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await handleProfileUpdate(e.currentTarget);
                  }}
                  className="space-y-4"
                >
                  <div>
                    <label
                      className="block text-sm font-medium mb-1"
                      htmlFor="name"
                    >
                      Username
                    </label>
                    <input
                      ref={nameField}
                      id="name"
                      type="text"
                      name="name"
                      value={formData.name}
                      autoComplete="name"
                      aria-invalid={!!nameError}
                      aria-describedby={nameError ? "name-error" : undefined}
                      onChange={(e) => {
                        const name = e.target.value;
                        setFormData((prev) => ({ ...prev, name }));
                      }}
                      className="w-full p-2 border border-gray-400 rounded-md"
                      required
                    />
                    {nameError && (
                      <p id="name-error" className="mt-1 text-sm text-red-600">
                        {nameError}
                      </p>
                    )}
                  </div>

                  <div hidden={isDemo}>
                    <label
                      className="block text-sm font-medium mb-1"
                      htmlFor="email"
                    >
                      Email
                    </label>
                    <input
                      id="email"
                      type="email"
                      name="email"
                      value={formData.email}
                      className="w-full p-2 border rounded-md bg-gray-100 text-gray-500"
                      disabled
                      readOnly
                    />
                  </div>

                  {/* Hidden field for existing avatar */}
                  {typeof formData.avatar === "string" &&
                    formData.avatar &&
                    !imagePreview && (
                      <input
                        type="hidden"
                        name="avatar"
                        value={formData.avatar}
                      />
                    )}

                  {/* Action Buttons */}
                  <div className="flex gap-3 pt-4">
                    <Button
                      type="submit"
                      text={isSubmitting ? "Saving..." : "Save changes"}
                      disabled={isSubmitting}
                      className="px-5 py-2 text-base"
                    />
                    <Button
                      text="Cancel"
                      variant="outline"
                      onClick={handleEditToggle}
                      disabled={isSubmitting}
                      className="px-5 py-2 text-base"
                    />
                  </div>
                </form>
              </div>
            ) : (
              /* View Mode */
              <div className="flex w-full flex-col items-center md:items-start">
                {/* Long names and emails wrap rather than widen the pane */}
                <h3 className="flex max-w-full items-center gap-2 text-xl font-semibold tracking-tight mb-4">
                  <span className="min-w-0 wrap-anywhere">
                    {user.name || "User"}
                  </span>
                  {user.isSupporter && <SupporterCrown className="w-6 h-6" />}
                </h3>
                <div className="max-w-full space-y-2 mb-6 text-center md:text-left">
                  <p className="text-gray-600 wrap-anywhere">
                    <span className="font-medium">Email:</span>{" "}
                    {isDemo
                      ? "None (demo account)"
                      : user.email || "Not available"}
                  </p>
                  {user.location && (
                    <p className="text-gray-600">
                      <span className="font-medium">Location:</span>{" "}
                      {user.location.latitude.toFixed(4)},{" "}
                      {user.location.longitude.toFixed(4)}
                    </p>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="flex gap-3 flex-col md:flex-row">
                  <Button
                    ref={editButton}
                    text="Edit profile"
                    onClick={handleEditToggle}
                    className="px-5 py-2 text-base"
                  />
                  <Button
                    text="Delete account"
                    variant="ghost"
                    onClick={handleDeleteAccount}
                    className="px-5 py-2 text-base text-red-700 not-disabled:hover:bg-red-50"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export default UserAccount;
