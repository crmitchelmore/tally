package com.tally.core.auth

import kotlinx.serialization.Serializable

/**
 * Represents the authenticated user.
 */
@Serializable
data class TallyUser(
    val id: String,
    val clerkId: String,
    val email: String? = null,
    val name: String? = null,
    val avatarUrl: String? = null,
    val createdAt: String,
    val updatedAt: String,
    @kotlinx.serialization.Transient val offerKeyring: Boolean = false
)

/**
 * Response from POST /api/v1/auth/user endpoint.
 */
@Serializable
data class AuthUserResponse(
    val user: TallyUser,
    val keyringMigration: Boolean = false
)
