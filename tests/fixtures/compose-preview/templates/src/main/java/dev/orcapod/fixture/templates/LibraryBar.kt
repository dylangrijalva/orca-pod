package dev.orcapod.fixture.templates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.tooling.preview.Preview

@Preview(widthDp = 32, heightDp = 16)
@Composable
fun LibraryBar() {
    Box(Modifier.fillMaxSize().background(Color.Blue))
}
