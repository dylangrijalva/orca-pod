package dev.orcapod.fixture.app

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview

@Preview
@Composable
fun Broken() {
    error("Forecast unavailable")
}
