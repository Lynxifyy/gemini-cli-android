package com.gemini.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.geminicli.android.R

@Composable
fun GoogleIcon(size: Dp = 22.dp) {
    Image(
        painterResource(R.drawable.ic_google),
        contentDescription = "Google",
        modifier = Modifier.size(size),
    )
}

@Composable
fun GithubIcon(size: Dp = 22.dp, tint: Color = Color.White) {
    Icon(
        painterResource(R.drawable.ic_github),
        contentDescription = "GitHub",
        modifier = Modifier.size(size),
        tint = tint,
    )
}
