# ============================================================
# TriciGo Client — ProGuard / R8 rules
# ============================================================
# The store build runs R8 with these rules (plugins/with-proguard-rules.js).
# Every dependency that uses reflection, JNI, or serialization at
# runtime needs an explicit -keep so R8 doesn't strip it. A dependency
# with Android code and no rule here fails androidReleaseBuild.test.ts.
# ============================================================

# Preserve line numbers so Sentry stack traces are useful.
-keepattributes LineNumberTable,SourceFile
-renamesourcefileattribute SourceFile

# ── Hermes VM ──────────────────────────────────────────────────────
-keep class com.facebook.hermes.** { *; }
-keep class com.facebook.jni.** { *; }

# ── React Native new-architecture / Fabric / TurboModules ─────────
# The bridge and TurboModule glue is resolved reflectively at boot.
-keep class com.facebook.react.bridge.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }
-keep @com.facebook.proguard.annotations.DoNotStrip class *
-keepclassmembers class * {
    @com.facebook.proguard.annotations.DoNotStrip *;
}

# ── Reanimated / Worklets ─────────────────────────────────────────
-keep class com.swmansion.reanimated.** { *; }
-keep class com.swmansion.worklets.** { *; }

# ── React Native Screens ───────────────────────────────────────────
-keep class com.swmansion.rnscreens.** { *; }

# ── React Native SVG ───────────────────────────────────────────────
-keep class com.horcrux.svg.** { *; }

# ── React Native Gesture Handler ───────────────────────────────────
-keep class com.swmansion.gesturehandler.** { *; }

# ── React Native community libs (AsyncStorage, NetInfo, WebView, …) ─
# Catch-all para cualquier lib bajo el namespace com.reactnativecommunity.
# Cubre @react-native-async-storage/async-storage, @react-native-community/netinfo,
# react-native-webview, y futuras libs que sigan esta convención.
-keep class com.reactnativecommunity.** { *; }
-keep interface com.reactnativecommunity.** { *; }
-dontwarn com.reactnativecommunity.**

# ── Safe Area Context (th3rdwave) ──────────────────────────────────
-keep class com.th3rdwave.safeareacontext.** { *; }
-dontwarn com.th3rdwave.safeareacontext.**

# ── DateTimePicker (reactcommunity) ────────────────────────────────
-keep class com.reactcommunity.rndatetimepicker.** { *; }
-dontwarn com.reactcommunity.**

# ── Assets referenciados por nombre (fonts, raw) ──────────────────
# shrinkResources puede eliminar TTFs si no detecta referencia estática.
# RN/Expo cargan fuentes por nombre string → R8 no las puede trazar.
-keep class **.R$* { *; }
-keepclassmembers class **.R$raw { *; }
-keepclassmembers class **.R$font { *; }
-keepclassmembers class **.R$drawable { *; }

# ── Expo modules core ──────────────────────────────────────────────
# Also covers our own module: expo.modules.webviewproxy.
-keep class expo.** { *; }
-dontwarn expo.modules.**

# ── Mapbox Maps SDK ────────────────────────────────────────────────
# Mapbox loads native .so via JNI and uses reflection on GL configs.
-keep class com.mapbox.** { *; }
-keep interface com.mapbox.** { *; }
-dontwarn com.mapbox.**

# rnmapbox/maps bridge
-keep class com.rnmapbox.rnmbx.** { *; }
-dontwarn com.rnmapbox.rnmbx.**

# ── Sentry (@sentry/react-native) ──────────────────────────────────
-keep class io.sentry.** { *; }
-dontwarn io.sentry.**

# ── OkHttp / Okio (Supabase client transport) ─────────────────────
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase

# ── Kotlin coroutines ──────────────────────────────────────────────
-keepnames class kotlinx.coroutines.internal.MainDispatcherFactory {}
-keepnames class kotlinx.coroutines.CoroutineExceptionHandler {}
-keepclassmembernames class kotlinx.** { volatile <fields>; }
-dontwarn kotlinx.coroutines.flow.**

# ── Firebase / Google Play Services (push notifications) ──────────
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**

# ── Parcelable / Serializable classes ──────────────────────────────
-keepclassmembers class * implements android.os.Parcelable {
  public static final android.os.Parcelable$Creator CREATOR;
}
-keepnames class * implements java.io.Serializable
-keepclassmembers class * implements java.io.Serializable {
  static final long serialVersionUID;
  private static final java.io.ObjectStreamField[] serialPersistentFields;
  !static !transient <fields>;
  private void writeObject(java.io.ObjectOutputStream);
  private void readObject(java.io.ObjectInputStream);
  java.lang.Object writeReplace();
  java.lang.Object readResolve();
}

# ── Enums & native methods ─────────────────────────────────────────
-keepclassmembers enum * {
  public static **[] values();
  public static ** valueOf(java.lang.String);
}
-keepclasseswithmembernames class * {
  native <methods>;
}

# ── App package (TriciGo) ──────────────────────────────────────────
-keep class app.tricigo.client.** { *; }
