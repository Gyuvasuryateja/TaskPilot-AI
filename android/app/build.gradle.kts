plugins { id("com.android.application") }

android {
    namespace = "ai.taskpilot.mobile"
    compileSdk = 36

    defaultConfig {
        applicationId = "ai.taskpilot.mobile"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
}
