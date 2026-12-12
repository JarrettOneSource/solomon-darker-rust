//! The Website save document, the interchange format for web game saves.
//! Native host checkpoints remain their own durable format; this boundary translates
//! the document's component rows into the existing simulation owners.

mod contract;
mod create;
mod normalize;
mod profile;
mod projection;
mod restore;
pub(crate) mod value;

pub use create::{
    CreateSaveOptions, CreatedRecoverySave, create, create_profile, create_with_party_recovery,
    retire,
};
pub use profile::{RestoredGameProfile, hydrate_profile, restore_profile};
pub use restore::{RestoredGameSave, restore};

pub use contract::{
    MAX_SAFE_INTEGER, MAX_SAVE_BYTES, NativeSaveFile, NativeSaveSource, ParsedContinuation,
    ParsedSaveDocument, SCHEMA_VERSION, SaveIntegrity, SaveMetadata, SaveSummary, SaveWorldKind,
    parse,
};

#[cfg(test)]
#[path = "../../sim/tests/support/mod.rs"]
mod support;

#[cfg(test)]
mod tests {
    use super::value::{decode, encode};
    use serde_json::Value;
    use solomon_sim::economy::HubEconomyState;

    fn current_runtime_fixture(family: &str) -> Value {
        use sha2::{Digest, Sha256};
        let bytes = miniz_oxide::inflate::decompress_to_vec_zlib(include_bytes!(
            "../../sim/tests/fixtures/website/current-save-runtime-goldens.json.zlib"
        ))
        .unwrap();
        let digest =
            Sha256::digest(&bytes).iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        assert_eq!(
            digest,
            include_str!(
                "../../sim/tests/fixtures/website/current-save-runtime-goldens.json.sha256"
            )
            .split_whitespace()
            .next()
            .unwrap()
        );
        let mut fixture: Value = serde_json::from_slice(&bytes).unwrap();
        fixture["families"].as_object_mut().unwrap().remove(family).unwrap()
    }

    fn live_simulation(state: &solomon_sim::session::GameSession, player_id: &str) -> Value {
        let mut actual = super::projection::simulation(state, player_id).unwrap();
        // Future ticks include menu authorization that the disk projection omits.
        actual["inventoryDyeSessions"] = encode(&state.inventory_dye_sessions).unwrap();
        actual
    }

    #[test]
    fn restored_enemy_worlds_keep_the_same_controller_rng_and_future_ticks() {
        replay_saved_worlds(&current_runtime_fixture("save-world-migration"));
    }

    #[test]
    fn restored_weld_and_secondary_actors_continue_in_the_shared_spell_queue() {
        replay_saved_worlds(&current_runtime_fixture("save-spell-migration"));
    }

    #[test]
    fn restored_scenery_preserves_independent_tables_through_native_checkpoints() {
        let fixture = current_runtime_fixture("save-scenery-retention");
        for case in fixture["cases"].as_array().unwrap() {
            if case["accepted"] == false {
                continue;
            }
            let mut restored = super::restore(&case["document"].to_string()).unwrap();
            let checkpoint = serde_json::to_string(&restored.session.checkpoint()).unwrap();
            restored.session = solomon_sim::session::GameSession::restore(
                serde_json::from_str(&checkpoint).unwrap(),
                restored.loaded_boneyard.clone(),
            )
            .unwrap();
            let actual = live_simulation(&restored.session, &restored.player_id);
            super::support::assert_website_json(
                &actual,
                &case["frames"][0]["simulation"],
                &format!("{} native checkpoint", case["name"]),
                &[],
            );
        }
        replay_saved_worlds(&fixture);
    }

    // Frozen Website saves predate native guidance recovery. No fixture bytes
    // change: old in-flight motion stays asserted; only newly released held saves
    // displace the refuted trajectory. Independent checkpoint tests assert every
    // new guidance field, old absence defaults and current read/reexport identity.
    fn qualify_recorded_boulders(value: &mut Value, corrected_release: bool) {
        match value {
            Value::Object(fields) => {
                if fields.get("kind") == Some(&serde_json::json!("weld-persistent"))
                    && fields.get("buildId").is_some_and(|build| {
                        *build == solomon_sim::profile::WeldBuildId::EtherealBoulder.id()
                    })
                {
                    for key in [
                        "lifetimeTicksRemaining",
                        "speedFactor",
                        "flightSpeed",
                        "headingDegrees",
                        "reacquiresTarget",
                        "targetId",
                        "trackingTicksRemaining",
                        "turnAccumulator",
                        "turnInput",
                    ] {
                        fields.remove(key);
                    }
                    if corrected_release
                        && fields.get("phase") == Some(&serde_json::json!("flight"))
                    {
                        for key in ["direction", "origin", "velocity", "orientation"] {
                            fields.remove(key);
                        }
                    }
                }
                for child in fields.values_mut() {
                    qualify_recorded_boulders(child, corrected_release);
                }
            }
            Value::Array(children) => {
                for child in children {
                    qualify_recorded_boulders(child, corrected_release);
                }
            }
            _ => {}
        }
    }

    fn replay_saved_worlds(fixture: &Value) {
        for case in fixture["cases"].as_array().unwrap() {
            let result = super::restore(&case["document"].to_string());
            if case["accepted"].as_bool() == Some(false) {
                let error = result.err().unwrap_or_else(|| panic!("{} was accepted", case["name"]));
                assert_eq!(error, case["error"].as_str().unwrap(), "{}", case["name"]);
                continue;
            }
            let mut restored = result.unwrap_or_else(|error| panic!("{}: {error}", case["name"]));
            let navigation = restored
                .loaded_boneyard
                .as_ref()
                .map(solomon_sim::boneyard::navigation::NavigationSet::for_scene);
            let mut elapsed = 0;
            for frame in case["frames"].as_array().unwrap() {
                while elapsed < frame["ticks"].as_u64().unwrap() {
                    restored.session.step(
                        &std::collections::BTreeMap::new(),
                        solomon_sim::session::GameSessionTickContext {
                            navigation: navigation.as_ref(),
                            ..Default::default()
                        },
                    );
                    elapsed += 1;
                }
                let mut actual = live_simulation(&restored.session, &restored.player_id);
                let mut expected = frame["simulation"].clone();
                let corrected_release =
                    case["name"].as_str().is_some_and(|name| name.starts_with("weld-1006-held-"));
                qualify_recorded_boulders(&mut actual, corrected_release);
                qualify_recorded_boulders(&mut expected, corrected_release);
                super::support::assert_website_json(
                    &actual,
                    &expected,
                    &format!("{} tick{elapsed}", case["name"]),
                    &[],
                );
            }
        }
    }

    #[test]
    fn respawn_protection_restores_only_the_saved_duration() {
        let fixture = current_runtime_fixture("save-active");
        let case = fixture["cases"]
            .as_array()
            .unwrap()
            .iter()
            .find(|case| case["accepted"] != false)
            .unwrap();
        let mut document = case["document"].clone();
        let clock =
            "/continuation/simulation/playerEntities/progressions/0/respawnShieldTicksRemaining";
        let mut restored = super::restore(&document.to_string()).unwrap();
        let player =
            &mut restored.session.participants.get_mut(&restored.player_id).unwrap().player;
        assert_eq!(player.combat.respawn_shield_ticks_remaining, 0);
        player.combat.respawn_shield_ticks_remaining = 317;
        let saved = super::create(super::CreateSaveOptions {
            state: &restored.session,
            player_id: &restored.player_id,
            loaded_boneyard: restored.loaded_boneyard.as_ref(),
            metadata: &restored.metadata,
            party_rejoin_token: None,
        })
        .unwrap();
        let resumed = super::restore(&saved).unwrap();
        assert_eq!(
            resumed.session.participants[&resumed.player_id]
                .player
                .combat
                .respawn_shield_ticks_remaining,
            317
        );
        document = serde_json::from_str(&saved).unwrap();
        for invalid in [-1.0, 1.5, 501.0] {
            *document.pointer_mut(clock).unwrap() = invalid.into();
            assert!(
                super::restore(&document.to_string()).unwrap_err().contains("respawn shield ticks")
            );
        }
    }

    #[test]
    fn saved_components_rebuild_runtime_and_reject_invalid_persistent_choices() {
        let fixture = current_runtime_fixture("save-migration");
        for case in fixture["cases"].as_array().unwrap() {
            let result = super::restore(&case["document"].to_string());
            if case["accepted"].as_bool() == Some(false) {
                assert_eq!(
                    result.unwrap_err(),
                    case["error"].as_str().unwrap(),
                    "{}",
                    case["name"]
                );
                continue;
            }
            let restored = result.unwrap_or_else(|error| panic!("{}: {error}", case["name"]));
            let projected =
                super::projection::simulation(&restored.session, &restored.player_id).unwrap();
            super::support::assert_website_json(
                &projected["world"]["participants"],
                &case["restored"]["hubParticipants"],
                &format!("{} Hub participants", case["name"]),
                &[],
            );
            for field in [
                "playerEntities",
                "primarySpells",
                "secondaryAbilities",
                "run",
                "worldManagerOrder",
                "gameRng",
            ] {
                super::support::assert_website_json(
                    &projected[field],
                    &case["restored"][field],
                    &format!("{} {field}", case["name"]),
                    &[],
                );
            }
        }
    }

    #[test]
    fn action_feedback_follows_real_transactions_and_clears_only_on_run_archive() {
        use solomon_sim::economy::{CompletedRunEconomyArchive, EquipmentSlot, HubInventoryAction};
        use solomon_sim::hub::interaction::HubInteractionId;
        use solomon_sim::profile::WizardElement;

        let fixture = current_runtime_fixture("save-profile");
        let owner = fixture["playerId"].as_str().unwrap();
        let mut restored = super::restore(&fixture["feedbackDocument"].to_string()).unwrap();
        for case in fixture["feedbackActions"].as_array().unwrap() {
            let command = &case["command"];
            let item_id = || command["itemId"].as_u64().unwrap();
            let action = match command["type"].as_str().unwrap() {
                "buy-fomentius" => HubInventoryAction::BuyFomentius { item_id: item_id() },
                "close-hagatha" => HubInventoryAction::CloseHagatha,
                "dowse" => HubInventoryAction::Dowse { reference_item_id: None },
                "close-dowsing" => HubInventoryAction::CloseDowsing,
                "transfer" => HubInventoryAction::Transfer {
                    item_id: item_id(),
                    direction: decode(command["direction"].clone()).unwrap(),
                    gesture: decode(command["gesture"].clone()).unwrap(),
                },
                "acknowledge-npc-hint" => HubInventoryAction::AcknowledgeNpcHint {
                    interaction_id: HubInteractionId::Teacher,
                },
                "unequip" => HubInventoryAction::Unequip {
                    slot: EquipmentSlot::Hat,
                    destination_sack_id: None,
                    destination_slot: None,
                },
                "unforge" => HubInventoryAction::Unforge { item_id: item_id() },
                kind => panic!("unknown source feedback command {kind}"),
            };
            let result = restored.session.apply_inventory(owner, &action);
            assert_eq!(
                result.transaction.accepted,
                case["accepted"].as_bool().unwrap(),
                "{command}"
            );
            let economy = &restored.session.participants[owner].player.economy;
            super::support::assert_website_json(
                &encode(&economy.action_feedback).unwrap(),
                &case["feedback"],
                "actionFeedback",
                &[],
            );
            assert_eq!(economy.revision, case["revision"].as_u64().unwrap(), "{command}");
            super::support::assert_website_json(
                &encode(&economy.rng).unwrap(),
                &case["rng"],
                "economy RNG",
                &[],
            );
        }
        let economy = &mut restored.session.participants.get_mut(owner).unwrap().player.economy;
        economy.archive_completed_run(CompletedRunEconomyArchive {
            display_name: "Profile Oracle",
            ground_gold: 0,
            ground_items: &[],
            starter_element: WizardElement::Fire,
            transfer_carried_items: false,
        });
        assert_eq!(encode(&economy.action_feedback).unwrap(), fixture["archivedFeedback"]);
    }

    #[test]
    fn website_profiles_normalize_legacy_economies_and_hydrate_fresh_wizards() {
        use solomon_sim::session::{GameSession, GameSessionOptions};
        let fixture = current_runtime_fixture("save-profile");
        let owner = fixture["playerId"].as_str().unwrap();
        for case in fixture["cases"].as_array().unwrap() {
            let result = super::restore_profile(&case["document"].to_string());
            if !case["accepted"].as_bool().unwrap() {
                assert_eq!(
                    result.unwrap_err(),
                    case["error"].as_str().unwrap(),
                    "{}",
                    case["name"]
                );
                continue;
            }
            let profile = result.unwrap_or_else(|error| panic!("{}: {error}", case["name"]));
            super::support::assert_website_json(
                &encode(&profile.economy).unwrap(),
                &case["economy"],
                &format!("{} economy", case["name"]),
                &[],
            );
            super::support::assert_website_json(
                &encode(&profile.hagatha_runtime).unwrap(),
                &case["hagathaRuntime"],
                "hagathaRuntime",
                &[],
            );
            let mut state = GameSession::new(
                owner.into(),
                decode(fixture["config"].clone()).unwrap(),
                GameSessionOptions {
                    gameplay_rng_seed: 17,
                    combat_rng_seed: 91,
                    ..GameSessionOptions::default()
                },
            );
            super::hydrate_profile(&mut state, owner, &profile).unwrap();
            let actual = super::projection::simulation(&state, owner).unwrap();
            super::support::assert_website_json(
                &actual["playerEntities"],
                &case["players"],
                &format!("{} hydrated", case["name"]),
                &[],
            );
        }
    }

    #[test]
    fn current_website_continuations_restore_canonical_session_owners() {
        let fixture = current_runtime_fixture("save-document");
        let active = current_runtime_fixture("save-active");
        for case in
            fixture["cases"].as_array().unwrap().iter().chain(active["cases"].as_array().unwrap())
        {
            if case["accepted"] == false {
                assert_eq!(
                    super::restore(&case["document"].to_string()).unwrap_err(),
                    case["error"].as_str().unwrap(),
                    "{}",
                    case["name"]
                );
                continue;
            }
            let restored = super::restore(&case["document"].to_string())
                .unwrap_or_else(|error| panic!("{}: {error}", case["name"]));
            let expected = &case["restored"];
            let reencoded = super::create(super::CreateSaveOptions {
                state: &restored.session,
                player_id: &restored.player_id,
                loaded_boneyard: restored.loaded_boneyard.as_ref(),
                metadata: &restored.metadata,
                party_rejoin_token: None,
            })
            .unwrap_or_else(|error| panic!("{} encode: {error}", case["name"]));
            // Restoring the Hub reconstructs its 900-tick student population. Only these
            // independently recomputed trigonometric trajectories admit the named tolerance;
            // saved values, discrete ownership and all Boneyard state remain exact.
            let student_count = case["reencoded"]["continuation"]["simulation"]["world"]["studentPopulation"]["students"].as_array().map_or(0, Vec::len);
            let trig_paths: Vec<String> = (0..student_count)
                .flat_map(|index| {
                    [
                        "wander.x",
                        "wander.y",
                        "position.x",
                        "position.y",
                        "framePhase",
                        "gaitDegrees",
                        "profile.pushResistance",
                    ]
                    .map(|field| format!(".world.studentPopulation.students[{index}].{field}"))
                })
                .collect();
            let mut expected_reencoded = case["reencoded"].clone();
            expected_reencoded["schemaVersion"] = serde_json::json!(super::SCHEMA_VERSION);
            super::support::assert_website_json(
                &serde_json::from_str(&reencoded).unwrap(),
                &expected_reencoded,
                &format!("{} reencoded", case["name"]),
                &trig_paths.iter().map(String::as_str).collect::<Vec<_>>(),
            );
            assert_eq!(restored.session.ticks, expected["tick"].as_u64().unwrap());
            super::support::assert_website_json(
                &encode(&restored.session.gameplay_rng).unwrap(),
                &expected["gameRng"],
                "gameRng",
                &[],
            );
            super::support::assert_website_json(
                &encode(&restored.session.combat_rng).unwrap(),
                &expected["combatRng"],
                "combatRng",
                &[],
            );
            let player = &restored.session.participants[&restored.player_id];
            super::support::assert_website_json(
                &encode(&player.player.economy).unwrap(),
                &expected["playerEntities"]["economies"][0],
                "economy",
                &[],
            );
            super::support::assert_website_json(
                &encode(&player.player.skill_runtime).unwrap(),
                &expected["playerEntities"]["skillRuntimes"][0],
                "skillRuntime",
                &[],
            );
            super::support::assert_website_json(
                &encode(&player.lighting).unwrap(),
                &expected["playerEntities"]["lightings"][0],
                "lighting",
                &[],
            );
        }
    }

    /// Website saves write `insight` only on a level-up option Creativity marked, and
    /// schema-3 saves predate the death age. The game continues them and saves them again.
    #[test]
    fn website_saves_restore_without_the_fields_they_omit() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../sim/tests/fixtures/website/save-omitted-field-goldens.json"
        ))
        .unwrap();
        for case in fixture["cases"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let document = case["document"].as_str().unwrap();
            let saved: Value = serde_json::from_str(document).unwrap();
            let progression = &saved.get("continuation").unwrap_or(&saved)["simulation"]["playerEntities"]
                ["progressions"][0];
            let restored =
                super::restore(document).unwrap_or_else(|error| panic!("{name}: {error}"));
            let player = &restored.session.participants[&restored.player_id].player;
            if progression.get("deathAgeTicks").is_none() {
                assert_eq!(player.combat.death_age_ticks, 0, "{name}");
            }
            if let Some(offer) = progression["pendingOffer"].as_object() {
                let options: Vec<_> = offer["options"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|option| {
                        (option["skillId"].as_u64().unwrap() as usize, option["insight"] == true)
                    })
                    .collect();
                let restored_offer = player.progression.pending_offer.as_ref().unwrap();
                let restored_options: Vec<_> = restored_offer
                    .options
                    .iter()
                    .map(|option| (option.skill_id, option.insight))
                    .collect();
                assert_eq!(restored_options, options, "{name}");
            }
            let rewritten = super::create(super::CreateSaveOptions {
                state: &restored.session,
                player_id: &restored.player_id,
                loaded_boneyard: restored.loaded_boneyard.as_ref(),
                metadata: &restored.metadata,
                party_rejoin_token: None,
            })
            .unwrap_or_else(|error| panic!("{name} encode: {error}"));
            let again = super::restore(&rewritten)
                .unwrap_or_else(|error| panic!("{name} restore of the rewrite: {error}"));
            let again = &again.session.participants[&again.player_id].player;
            assert_eq!(again.progression.pending_offer, player.progression.pending_offer, "{name}");
            assert_eq!(again.combat, player.combat, "{name}");
        }
    }

    #[test]
    fn website_save_envelopes_preserve_legacy_summaries_and_rejections() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../sim/tests/fixtures/website/save-document-goldens.json"
        ))
        .unwrap();
        for case in fixture["contracts"].as_array().unwrap() {
            let result = super::parse(case["text"].as_str().unwrap());
            if !case["accepted"].as_bool().unwrap() {
                assert_eq!(
                    result.unwrap_err(),
                    case["error"].as_str().unwrap(),
                    "{}",
                    case["name"]
                );
                continue;
            }
            let parsed = result.unwrap_or_else(|error| panic!("{}: {error}", case["name"]));
            assert_eq!(parsed.source_schema_version, case["sourceSchemaVersion"].as_u64().unwrap());
            let summary = parsed.continuation.as_ref().map(|value| &value.summary);
            super::support::assert_website_json(
                &encode(&summary).unwrap(),
                &case["summary"],
                "summary",
                &[],
            );
            assert_eq!(serde_json::to_value(parsed.metadata.integrity).unwrap(), case["integrity"]);
            assert_eq!(serde_json::to_value(parsed.metadata.mods).unwrap(), case["mods"]);
            let source_state: solomon_sim::modding::LuaValue =
                serde_json::from_str(case["text"].as_str().unwrap()).unwrap();
            if let Some(state) = source_state.as_object().unwrap().get("modState") {
                assert_eq!(
                    crate::json_value::stringify(&solomon_sim::modding::LuaValue::Object(
                        parsed.metadata.mod_state
                    ))
                    .unwrap(),
                    crate::json_value::stringify(state).unwrap()
                );
            }
            assert_eq!(
                serde_json::to_value(parsed.metadata.native_source).unwrap(),
                case["nativeSource"]
            );
        }
    }

    #[test]
    fn website_saved_economies_decode_without_changing_item_identity() {
        let fixture = current_runtime_fixture("save-document");
        for case in fixture["cases"].as_array().unwrap() {
            for profile in ["profileDocument", "retired"] {
                let source = &case[profile]["profile"]["economy"];
                let economy: HubEconomyState = decode(source.clone())
                    .unwrap_or_else(|error| panic!("{} {profile}: {error}", case["name"]));
                assert_eq!(economy.gold, source["gold"].as_u64().unwrap());
                assert_eq!(economy.next_item_id, source["nextItemId"].as_u64().unwrap());
                assert_eq!(economy.backpack.len(), source["backpack"].as_array().unwrap().len());
                assert_eq!(
                    economy.rng.words.to_vec(),
                    serde_json::from_value::<Vec<u32>>(source["rng"]["words"].clone()).unwrap()
                );
                super::support::assert_website_json(
                    &encode(&economy).unwrap(),
                    source,
                    "economy",
                    &[],
                );
            }
        }
    }
}
