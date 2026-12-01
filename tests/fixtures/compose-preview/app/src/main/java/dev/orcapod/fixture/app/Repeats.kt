package dev.orcapod.fixture.app

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview as Design
import dev.orcapod.fixture.templates.Skies

@Design(name = "Wide", widthDp = 200, heightDp = 64)
@Design(name = "Narrow", widthDp = 100, heightDp = 64)
@Composable
fun Repeated() = Forecast()

@Design(name = "Chart", widthDp = 164, heightDp = 64)
@Skies
@Composable
fun Combined() = Forecast()
