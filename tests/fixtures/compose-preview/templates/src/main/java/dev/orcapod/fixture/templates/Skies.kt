package dev.orcapod.fixture.templates

import android.content.res.Configuration
import androidx.compose.ui.tooling.preview.Preview

@Preview(name = "Day", group = "Sky", widthDp = 140, heightDp = 72)
@Preview(name = "Night", group = "Sky", widthDp = 140, heightDp = 72,
    uiMode = Configuration.UI_MODE_NIGHT_YES)
annotation class Skies

@Skies
annotation class NestedSkies
