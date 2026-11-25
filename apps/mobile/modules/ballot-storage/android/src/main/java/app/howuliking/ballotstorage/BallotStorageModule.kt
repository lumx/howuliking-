package app.howuliking.ballotstorage

import android.content.Context
import android.content.SharedPreferences
import android.preference.PreferenceManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class BallotStorageModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("HowULikingBallotStorage")

    AsyncFunction("eraseAccountBallots") { accountId: String ->
      LegacyBallotEraser.eraseAccountBallots(context, accountId)
    }
  }
}

internal object LegacyBallotEraser {
  private const val namespace = "howuliking.ballot."
  // expo-secure-store 58.0.3's Android default keychain service.
  private const val keychainService = "key_v1"
  private const val secureStorePreferences = "SecureStore"
  private val uuidPattern = Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")

  @Synchronized
  fun eraseAccountBallots(context: Context, accountId: String) {
    require(uuidPattern.matches(accountId)) { "Invalid account UUID" }

    val preferences = listOf(
      context.getSharedPreferences(secureStorePreferences, Context.MODE_PRIVATE),
      // Older expo-secure-store releases also removed legacy entries from the
      // default preferences file.
      PreferenceManager.getDefaultSharedPreferences(context),
    )
    preferences.forEach { eraseMatchingKeys(it, accountId) }
  }

  private fun eraseMatchingKeys(preferences: SharedPreferences, accountId: String) {
    val matchingKeys = preferences.all.keys.filter { isOwnedLegacyBallotKey(it, accountId) }
    if (matchingKeys.isEmpty()) return

    val editor = preferences.edit()
    matchingKeys.forEach(editor::remove)
    check(editor.commit()) { "Could not erase legacy ballots" }
  }

  private fun isOwnedLegacyBallotKey(storageKey: String, accountId: String): Boolean {
    val key = if (storageKey.startsWith("$keychainService-")) {
      storageKey.removePrefix("$keychainService-")
    } else {
      storageKey
    }
    if (!key.startsWith(namespace)) return false

    val remainder = key.removePrefix(namespace)
    val separator = remainder.indexOf('.')
    if (separator <= 0 || separator == remainder.lastIndex) return false
    val keyAccountId = remainder.substring(0, separator)
    val roundId = remainder.substring(separator + 1)
    return keyAccountId == accountId && uuidPattern.matches(roundId)
  }
}
