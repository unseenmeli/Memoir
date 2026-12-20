import AsyncStorage from "@react-native-async-storage/async-storage";
import { Feather } from "@expo/vector-icons";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Image,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { GlassSheetBackground } from "@/components/GlassSheetBackground";
import { GlassView } from "@/components/GlassView";
import type { PinPhoto, PinRecord } from "@/lib/data";
import { useDragToDismiss } from "@/lib/dragToDismiss";
import { haptics } from "@/lib/haptics";
import { deletePin } from "@/lib/pins";
import { getPalette, monoFont } from "@/lib/palette";
import { useTheme } from "@/lib/theme";

// Re-exported so the screens that render pins can keep importing the shape
// from the component that defines how a pin looks.
export type { PinPhoto, PinRecord };

const PHOTO_WIDTH = Dimensions.get("window").width - 40;

/**
 * A pin's photos come back in whatever order the join produced, which is not
 * upload order and not stable between fetches. Every photo's `path` ends in
 * `{index}-{name}` — a Cloudinary public id and a storage key alike (see
 * `uploadPhoto` in lib/pins.ts) — so sort by that index instead. This is what
 * makes "the first picture" stable everywhere it's shown.
 *
 * Anchored to the final path segment on purpose. Matching `/(\d+)-` anywhere
 * in the path used to hit the *pin id* first whenever a UUID happened to start
 * with 8 digits (~2.3% of them), which handed every photo on that pin the same
 * bogus index — precisely the collision `nextPhotoIndex` exists to prevent.
 */
function photoPathIndex(photo: PinPhoto): number | null {
  const basename = photo.path?.split("/").pop() ?? "";
  const match = basename.match(/^(\d+)-/);
  return match ? parseInt(match[1], 10) : null;
}

export function sortPhotos<T extends PinPhoto>(photos: T[]): T[] {
  const key = (photo: T) => photoPathIndex(photo) ?? Number.POSITIVE_INFINITY;
  return [...photos].sort((a, b) => key(a) - key(b));
}

/**
 * The next safe path index for a new photo on this pin — one past the
 * highest index already in use, so a freshly uploaded photo can never
 * collide with (and outrank) an existing one, even after some were removed.
 */
export function nextPhotoIndex(photos: PinPhoto[]): number {
  const highest = photos.reduce(
    (max, photo) => Math.max(max, photoPathIndex(photo) ?? -1),
    -1,
  );
  return highest + 1;
}

const PHOTO_HEIGHT = Math.round(PHOTO_WIDTH * 0.78);

/**
 * One photo in the pin's carousel.
 *
 * Photos arrive in every shape — portrait phone shots, wide panoramas — and a
 * fixed-ratio `cover` crop was lopping the top and bottom off tall ones (faces
 * and skylines lost). This shows the whole image with `contain`, over a
 * blurred, scaled copy of itself so the frame still reads as filled rather
 * than letterboxed with dead bars.
 */
function PinPhotoFrame({ uri }: { uri: string }) {
  return (
    <View
      style={{
        width: PHOTO_WIDTH,
        height: PHOTO_HEIGHT,
        backgroundColor: "#0d0c0c",
      }}
    >
      <Image
        source={{ cache: "force-cache", uri }}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
        blurRadius={22}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: "rgba(0,0,0,0.28)" },
        ]}
      />
      <Image
        source={{ cache: "force-cache", uri }}
        style={{ width: "100%", height: "100%" }}
        resizeMode="contain"
      />
    </View>
  );
}

/** e.g. "Added Jul 28, 2026 at 3:42 PM" */
function formatAddedAt(createdAt: number): string {
  const when = new Date(createdAt).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Added ${when}`;
}

/**
 * A rounded liquid-glass pill button — used for header text actions across
 * the pin details and pin composer sheets (Close/Edit/Delete, Cancel/Save).
 */
export function HeaderPill({
  label,
  color,
  onPress,
  disabled,
  loading,
  fill,
}: {
  label: string;
  color: string;
  onPress: () => void;
  disabled?: boolean;
  /** Shows a spinner in place of the label — e.g. while saving. */
  loading?: boolean;
  /**
   * Solid background instead of glass. Used for the primary action once it's
   * actually available, so "ready to save" is obvious at a glance rather than
   * being another grey pill among grey pills.
   */
  fill?: string;
}) {
  const body = (
    <View
      style={{
        paddingHorizontal: 16,
        paddingVertical: 8,
        minWidth: loading ? 40 : undefined,
        alignItems: "center",
      }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <Text className="text-sm font-outfit-semibold" style={{ color }}>
          {label}
        </Text>
      )}
    </View>
  );

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      className="active:opacity-70 disabled:opacity-40"
      style={{ borderRadius: 999, overflow: "hidden" }}
    >
      {fill ? (
        <View style={{ backgroundColor: fill }}>{body}</View>
      ) : (
        <GlassView radius={999} intensity={30}>
          {body}
        </GlassView>
      )}
    </Pressable>
  );
}

/**
 * A round glass icon button for secondary header actions (Edit/Delete) —
 * lighter-weight than a text pill, matching the compact icon toolbars native
 * detail screens (e.g. Photos) use once there's more than one action.
 */
function IconHeaderButton({
  icon,
  color,
  onPress,
  disabled,
  loading,
  accessibilityLabel,
}: {
  icon: keyof typeof Feather.glyphMap;
  color: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      className="active:opacity-70 disabled:opacity-40"
      style={{ borderRadius: 999, overflow: "hidden" }}
    >
      <GlassView radius={999} intensity={30}>
        <View
          style={{
            width: 38,
            height: 38,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {loading ? (
            <ActivityIndicator size="small" color={color} />
          ) : (
            <Feather name={icon} size={16} color={color} />
          )}
        </View>
      </GlassView>
    </Pressable>
  );
}

function MosaicTile({
  photo,
  onOpen,
  flex = 1,
}: {
  photo: PinPhoto;
  onOpen: (uri: string) => void;
  flex?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open photo fullscreen"
      onPress={() => onOpen(photo.url)}
      style={{ flex, overflow: "hidden", backgroundColor: "#050c0c" }}
    >
      <Image
        source={{ cache: "force-cache", uri: photo.url }}
        style={{ width: "100%", height: "100%" }}
        resizeMode="cover"
      />
    </Pressable>
  );
}
function PhotoMosaic({
  photos,
  onOpen,
}: {
  photos: PinPhoto[];
  onOpen: (uri: string) => void;
}) {
  const remaining = photos.slice(1);
  return (
    <View>
      <View
        style={{
          height: PHOTO_WIDTH * 0.9,
          borderRadius: 16,
          overflow: "hidden",
        }}
      >
        <MosaicTile photo={photos[0]} onOpen={onOpen} />
      </View>
      {remaining.map((photo, index) => {
        if (index % 3 !== 0) return null;
        const group = remaining.slice(index, index + 3);
        const mirror = Math.floor(index / 3) % 2 === 1;
        const slots = [
          { left: 0, top: 0.05, width: 0.62, height: 0.36 },
          { left: 0.68, top: 0.12, width: 0.32, height: 0.6 },
          { left: 0.1, top: 0.46, width: 0.5, height: 0.32 },
        ];
        return (
          <View
            key={photo.id}
            style={{
              height:
                PHOTO_WIDTH *
                (group.length === 1 ? 0.45 : group.length === 2 ? 0.74 : 0.8),
            }}
          >
            {group.map((item, slot) => {
              const box = slots[slot];
              return (
                <View
                  key={item.id}
                  style={{
                    position: "absolute",
                    left:
                      PHOTO_WIDTH *
                      (mirror ? 1 - box.left - box.width : box.left),
                    top: PHOTO_WIDTH * box.top,
                    width: PHOTO_WIDTH * box.width,
                    height: PHOTO_WIDTH * box.height,
                    borderRadius: 12,
                    overflow: "hidden",
                  }}
                >
                  <MosaicTile photo={item} onOpen={onOpen} />
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}

type PhotoLayout = "slideshow" | "collage" | "strips";

function PhotoStrips({
  photos,
  onOpen,
}: {
  photos: PinPhoto[];
  onOpen: (uri: string) => void;
}) {
  const visible = Math.min(photos.length, 5);
  const width = Math.max(72, (PHOTO_WIDTH - (visible - 1) * 2) / visible);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={photos.length > 5}
      nestedScrollEnabled
      contentContainerStyle={{ gap: 2 }}
    >
      {photos.map((photo) => (
        <View
          key={photo.id}
          style={{ width, height: PHOTO_WIDTH * 0.8, overflow: "hidden" }}
        >
          <MosaicTile photo={photo} onOpen={onOpen} />
        </View>
      ))}
    </ScrollView>
  );
}

export function PinDetails({
  pin,
  currentUserId,
  onClose,
  onShowOnMap,
  onEdit,
}: {
  pin: PinRecord | null;
  currentUserId: string;
  onClose: () => void;
  /** When provided (e.g. opened from the profile), shows a jump-to-map button. */
  onShowOnMap?: (pin: PinRecord) => void;
  /** When provided, owners get an Edit button that opens the composer on this pin. */
  onEdit?: (pin: PinRecord) => void;
}) {
  const { scheme } = useTheme();
  const palette = getPalette(scheme);
  const [deleting, setDeleting] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [photoLayout, setPhotoLayout] = useState<PhotoLayout>("collage");
  const [layoutReady, setLayoutReady] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const layoutKey = pin?.id ? `memoire:photo-layout:${pin.id}` : null;
  useEffect(() => {
    let active = true;
    setLayoutReady(false);
    setPhotoLayout("collage");
    if (layoutKey) {
      AsyncStorage.getItem(layoutKey)
        .then((value) => {
          if (
            active &&
            (value === "slideshow" || value === "collage" || value === "strips")
          )
            setPhotoLayout(value);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLayoutReady(true);
        });
    }
    return () => {
      active = false;
    };
  }, [layoutKey]);
  const choosePhotoLayout = async (layout: PhotoLayout) => {
    if (!layoutKey || savingLayout) return;
    setSavingLayout(true);
    setPhotoLayout(layout);
    setPhotoIndex(0);
    try {
      await AsyncStorage.setItem(layoutKey, layout);
    } catch {
      Alert.alert("Layout not saved", "Please try again.");
    } finally {
      setSavingLayout(false);
    }
  };
  const isOwner = !!pin && pin.owner?.id === currentUserId;
  const sortedPhotos = useMemo(
    () => (pin ? sortPhotos(pin.photos) : []),
    [pin],
  );
  const {
    gesture: dragGesture,
    style: dragStyle,
    reset: resetDrag,
  } = useDragToDismiss(onClose, !deleting);

  // Land back on the first photo (and the top of the sheet) whenever a
  // different pin opens, so nothing resumes mid-scroll/mid-drag from the
  // last pin that was shown. Deliberately does nothing on the way *out*:
  // snapping the sheet back to the top while the modal is still playing its
  // closing animation is what made a drag-down flick back up at the end.
  useEffect(() => {
    setViewerUri(null);
    if (!pin) return;
    setPhotoIndex(0);
    resetDrag();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin?.id]);

  function handlePhotoScrollEnd(e: NativeSyntheticEvent<NativeScrollEvent>) {
    setPhotoIndex(Math.round(e.nativeEvent.contentOffset.x / PHOTO_WIDTH));
  }

  function confirmDelete() {
    if (!pin) return;
    Alert.alert("Delete pin", `Delete "${pin.name}"? This can't be undone.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          setDeleting(true);
          try {
            // Only the id: the photo objects to remove are read back from the
            // database, so a photo this screen never managed to render still
            // gets its bytes cleaned up.
            await deletePin(pin.id);
            haptics.success();
            onClose();
          } catch (err) {
            haptics.error();
            Alert.alert(
              "Couldn't delete",
              (err as Error)?.message ?? "Try again.",
            );
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);
  }

  return (
    <Modal
      visible={!!pin}
      animationType="slide"
      // `pageSheet` uses iOS's own sheet dismissal, a slow spring that made
      // closing a pin feel laggy. An overlay modal keeps the slide but lets
      // the dismissal finish promptly.
      presentationStyle="overFullScreen"
      transparent
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {/*
       * A React Native `Modal` mounts into its own native window, separate
       * from the app's root view — with `transparent`+`statusBarTranslucent`
       * that window's own safe-area insets don't reliably reach the outer
       * `SafeAreaProvider` from `_layout.tsx`, so `SafeAreaView` below can
       * read a stale/zero top inset and let the header row sit under the
       * status bar. Nesting a fresh provider here forces a real measurement
       * scoped to this window. Gesture handler needs the same treatment
       * (`GestureHandlerRootView`) for the same reason, or the drag-to-close
       * handle below silently never recognizes touches.
       */}
      <SafeAreaProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>
          {/*
           * The blur/tint background lives INSIDE the translating view, not
           * outside it — so it's part of the card being dragged. If it sat
           * outside (static, full-screen) while only the header+content
           * moved, dragging down would reveal the sheet's own background in
           * the gap instead of the real screen underneath, since that
           * background never actually moved.
           */}
          <Animated.View style={[{ flex: 1 }, dragStyle]}>
            <GlassSheetBackground>
              <SafeAreaView className="flex-1" edges={["top", "bottom"]}>
                <GestureDetector gesture={dragGesture}>
                  <View>
                    {/* Grabber handle — also the drag-down-to-close target. */}
                    <View className="items-center pt-2">
                      <View
                        style={{
                          width: 36,
                          height: 4.5,
                          borderRadius: 3,
                          backgroundColor: palette.border,
                        }}
                      />
                    </View>

                    {/* Header */}
                    <View className="flex-row items-center justify-between px-5 py-3">
                      <HeaderPill
                        label="Close"
                        color={palette.accent}
                        onPress={onClose}
                      />
                      {isOwner ? (
                        <View className="flex-row items-center gap-2">
                          {onEdit && pin ? (
                            <IconHeaderButton
                              icon="edit-2"
                              color={palette.text}
                              accessibilityLabel="Edit pin"
                              disabled={deleting}
                              onPress={() => onEdit(pin)}
                            />
                          ) : null}
                          <IconHeaderButton
                            icon="trash-2"
                            color="#ef4444"
                            accessibilityLabel="Delete pin"
                            disabled={deleting}
                            loading={deleting}
                            onPress={confirmDelete}
                          />
                        </View>
                      ) : null}
                    </View>
                  </View>
                </GestureDetector>

                {pin ? (
                  <ScrollView
                    className="flex-1"
                    contentContainerClassName="px-5 pb-10 pt-8"
                  >
                    {/* Photos */}
                    {sortedPhotos.length > 1 && layoutReady && (
                      <View style={{ marginBottom: 14 }}>
                        <Text
                          style={{
                            color: palette.text,
                            fontSize: 13,
                            fontWeight: "600",
                            marginBottom: 8,
                          }}
                        >
                          Photo layout
                        </Text>
                        <View style={{ flexDirection: "row", gap: 8 }}>
                          {(["slideshow", "collage", "strips"] as const).map(
                            (layout) => (
                              <Pressable
                                key={layout}
                                accessibilityRole="radio"
                                accessibilityState={{
                                  selected: photoLayout === layout,
                                  disabled: savingLayout,
                                }}
                                disabled={savingLayout}
                                onPress={() => choosePhotoLayout(layout)}
                                style={{
                                  flex: 1,
                                  minHeight: 48,
                                  borderRadius: 12,
                                  borderWidth: 1,
                                  borderColor:
                                    photoLayout === layout
                                      ? palette.text
                                      : "transparent",
                                  backgroundColor: palette.surface2,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  flexDirection: "row",
                                  gap: 6,
                                }}
                              >
                                <Feather
                                  name={
                                    layout === "slideshow"
                                      ? "image"
                                      : layout === "collage"
                                        ? "grid"
                                        : "columns"
                                  }
                                  size={16}
                                  color={
                                    photoLayout === layout
                                      ? palette.text
                                      : palette.text
                                  }
                                />
                                <Text
                                  style={{
                                    color:
                                      photoLayout === layout
                                        ? palette.text
                                        : palette.text,
                                    fontSize: 12,
                                    fontWeight: "600",
                                  }}
                                >
                                  {layout === "slideshow"
                                    ? "Slideshow"
                                    : layout === "collage"
                                      ? "Collage"
                                      : "Strips"}
                                </Text>
                              </Pressable>
                            ),
                          )}
                        </View>
                        <Text
                          style={{
                            color: palette.text,
                            opacity: 0.6,
                            fontSize: 11,
                            marginTop: 6,
                          }}
                        >
                          Saved on this device
                        </Text>
                      </View>
                    )}

                    {sortedPhotos.length > 0 ? (
                      <View
                        style={{
                          borderRadius: 20,
                          overflow: "hidden",
                          backgroundColor:
                            sortedPhotos.length >= 2 &&
                            photoLayout === "collage"
                              ? "transparent"
                              : palette.surface2,
                        }}
                      >
                        {sortedPhotos.length >= 2 && (
                          <View
                            pointerEvents={
                              photoLayout === "collage" ? "auto" : "none"
                            }
                            accessibilityElementsHidden={
                              photoLayout !== "collage"
                            }
                            importantForAccessibility={
                              photoLayout === "collage"
                                ? "auto"
                                : "no-hide-descendants"
                            }
                            style={{
                              position:
                                photoLayout === "collage"
                                  ? "relative"
                                  : "absolute",
                              width: "100%",
                              opacity: photoLayout === "collage" ? 1 : 0,
                            }}
                          >
                            <PhotoMosaic
                              photos={sortedPhotos}
                              onOpen={setViewerUri}
                            />
                          </View>
                        )}
                        {sortedPhotos.length >= 2 && (
                          <View
                            pointerEvents={
                              photoLayout === "strips" ? "auto" : "none"
                            }
                            accessibilityElementsHidden={
                              photoLayout !== "strips"
                            }
                            importantForAccessibility={
                              photoLayout === "strips"
                                ? "auto"
                                : "no-hide-descendants"
                            }
                            style={{
                              position:
                                photoLayout === "strips"
                                  ? "relative"
                                  : "absolute",
                              width: "100%",
                              opacity: photoLayout === "strips" ? 1 : 0,
                            }}
                          >
                            <PhotoStrips
                              photos={sortedPhotos}
                              onOpen={setViewerUri}
                            />
                          </View>
                        )}
                        <View
                          pointerEvents={
                            sortedPhotos.length < 2 ||
                            photoLayout === "slideshow"
                              ? "auto"
                              : "none"
                          }
                          accessibilityElementsHidden={
                            sortedPhotos.length >= 2 &&
                            photoLayout !== "slideshow"
                          }
                          importantForAccessibility={
                            sortedPhotos.length < 2 ||
                            photoLayout === "slideshow"
                              ? "auto"
                              : "no-hide-descendants"
                          }
                          style={{
                            position:
                              sortedPhotos.length < 2 ||
                              photoLayout === "slideshow"
                                ? "relative"
                                : "absolute",
                            width: "100%",
                            opacity:
                              sortedPhotos.length < 2 ||
                              photoLayout === "slideshow"
                                ? 1
                                : 0,
                          }}
                        >
                          <>
                            <ScrollView
                              horizontal
                              pagingEnabled
                              showsHorizontalScrollIndicator={false}
                              onMomentumScrollEnd={handlePhotoScrollEnd}
                            >
                              {sortedPhotos.map((photo) => (
                                <Pressable
                                  key={photo.id}
                                  accessibilityRole="button"
                                  accessibilityLabel="Open photo fullscreen"
                                  onPress={() => setViewerUri(photo.url)}
                                >
                                  <PinPhotoFrame uri={photo.url} />
                                </Pressable>
                              ))}
                            </ScrollView>
                            {sortedPhotos.length > 1 ? (
                              <View
                                pointerEvents="none"
                                className="absolute inset-x-0 bottom-2.5 flex-row items-center justify-center gap-1.5"
                              >
                                {sortedPhotos.map((photo, i) => (
                                  <View
                                    key={photo.id}
                                    style={{
                                      width: i === photoIndex ? 14 : 5.5,
                                      height: 5.5,
                                      borderRadius: 3,
                                      backgroundColor:
                                        i === photoIndex
                                          ? "#ffffff"
                                          : "rgba(255,255,255,0.45)",
                                    }}
                                  />
                                ))}
                              </View>
                            ) : null}
                          </>
                        </View>
                      </View>
                    ) : (
                      <View
                        style={{
                          height: 160,
                          borderRadius: 20,
                          overflow: "hidden",
                        }}
                      >
                        <GlassView radius={20} intensity={20}>
                          <View className="flex-1 items-center justify-center">
                            <Feather
                              name="image"
                              size={28}
                              color={palette.textDim}
                            />
                            <Text
                              className="mt-2 text-sm font-outfit"
                              style={{ color: palette.textDim }}
                            >
                              No photos
                            </Text>
                          </View>
                        </GlassView>
                      </View>
                    )}

                    <View className="gap-3 pt-5">
                      <Text
                        className="text-2xl font-outfit-semibold tracking-tight"
                        style={{ color: palette.text }}
                      >
                        {pin.name}
                      </Text>

                      {pin.description ? (
                        <Text
                          className="text-base leading-6 font-outfit"
                          style={{ color: palette.textDim }}
                        >
                          {pin.description}
                        </Text>
                      ) : (
                        <Text
                          className="text-base italic font-outfit"
                          style={{ color: palette.textDim }}
                        >
                          No description yet.
                        </Text>
                      )}

                      <View className="flex-row items-center gap-1.5 pt-1">
                        <Feather
                          name="map-pin"
                          size={12}
                          color={palette.textDim}
                        />
                        <Text
                          style={{
                            fontFamily: monoFont,
                            fontSize: 11,
                            color: palette.textDim,
                          }}
                        >
                          {pin.latitude.toFixed(5)}, {pin.longitude.toFixed(5)}
                        </Text>
                      </View>

                      <View className="flex-row items-center gap-1.5">
                        <Feather
                          name="clock"
                          size={12}
                          color={palette.textDim}
                        />
                        <Text
                          style={{
                            fontFamily: monoFont,
                            fontSize: 11,
                            color: palette.textDim,
                          }}
                        >
                          {formatAddedAt(pin.createdAt)}
                        </Text>
                      </View>

                      {onShowOnMap ? (
                        <Pressable
                          onPress={() => {
                            haptics.tap();
                            onShowOnMap(pin);
                          }}
                          className="mt-3 flex-row items-center justify-center gap-2 rounded-2xl px-4 py-3.5 active:opacity-80"
                          style={{ backgroundColor: palette.accent }}
                        >
                          <Feather
                            name="navigation"
                            size={16}
                            color={palette.accentFg}
                          />
                          <Text
                            className="text-base font-outfit-semibold"
                            style={{ color: palette.accentFg }}
                          >
                            Take me to the pin
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </ScrollView>
                ) : null}
              </SafeAreaView>
            </GlassSheetBackground>
          </Animated.View>
        </GestureHandlerRootView>
      </SafeAreaProvider>
      {viewerUri ? (
        <Modal
          visible
          animationType="fade"
          presentationStyle="fullScreen"
          onRequestClose={() => setViewerUri(null)}
        >
          <SafeAreaProvider>
            <SafeAreaView style={{ flex: 1, backgroundColor: "#000" }}>
              <View style={{ flex: 1 }}>
                <Image
                  source={{ cache: "force-cache", uri: viewerUri }}
                  style={{ flex: 1, width: "100%" }}
                  resizeMode="contain"
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close photo"
                  onPress={() => setViewerUri(null)}
                  style={{
                    position: "absolute",
                    top: 12,
                    right: 16,
                    padding: 12,
                    borderRadius: 24,
                    backgroundColor: "rgba(0,0,0,0.6)",
                  }}
                >
                  <Feather name="x" size={24} color="#fff" />
                </Pressable>
              </View>
            </SafeAreaView>
          </SafeAreaProvider>
        </Modal>
      ) : null}
    </Modal>
  );
}
