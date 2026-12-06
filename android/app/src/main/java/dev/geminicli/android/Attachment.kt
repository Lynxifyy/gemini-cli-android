package dev.geminicli.android

import org.json.JSONObject

/** A file the user attached to a chat turn. */
data class Attachment(
    val name: String,
    val path: String,
    val size: Long,
    val success: Boolean,
    val isImage: Boolean = false,
    val width: Int = 0,
    val height: Int = 0,
    val error: String = "",
    val display: String = "",
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("name", name)
        put("path", path)
        put("size", size)
        put("success", success)
        put("isImage", isImage)
        put("width", width)
        put("height", height)
        put("error", error)
        put("display", display)
    }

    companion object {
        fun fromJson(item: JSONObject?): Attachment? {
            if (item == null) return null
            val name = item.optString("name")
            if (name.isBlank()) return null
            return Attachment(
                name = name,
                path = item.optString("path"),
                size = item.optLong("size"),
                success = item.optBoolean("success", true),
                isImage = item.optBoolean("isImage"),
                width = item.optInt("width"),
                height = item.optInt("height"),
                error = item.optString("error"),
                display = item.optString("display"),
            )
        }
    }
}
