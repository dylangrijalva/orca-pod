package dev.orcapod.fixture.app

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.tooling.preview.PreviewParameter
import androidx.compose.ui.tooling.preview.PreviewParameterProvider
import dev.orcapod.fixture.templates.NestedSkies
import dev.orcapod.fixture.templates.Skies

@Composable
fun Forecast(label: String = stringResource(R.string.forecast)) {
    val ink = if (isSystemInDarkTheme()) Color.White else Color.Black
    val sky = if (isSystemInDarkTheme()) Color(0xff253452) else Color(0xffa9dbe8)
    Box(Modifier.fillMaxSize().background(sky), contentAlignment = Alignment.Center) {
        Text(label, color = ink)
    }
}

@Preview(name = "Harbor", widthDp = 160, heightDp = 80)
@Composable
fun Harbor() = Forecast()

@Skies
@Composable
fun Tide() = Forecast()

@NestedSkies
@Composable
fun Nested() = Forecast()

@PreviewLightDark
@Composable
fun Daylight() = Forecast()

class Stations : PreviewParameterProvider<String> {
    override val values = sequenceOf("North", "South", "West")
}

@Preview(widthDp = 120, heightDp = 64)
@Composable
fun Station(@PreviewParameter(Stations::class, limit = 2) name: String) = Forecast(name)
