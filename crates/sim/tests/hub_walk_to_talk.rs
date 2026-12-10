use solomon_sim::Vec2;
use solomon_sim::hub::interaction::{
    HubInteractionAvailability, HubInteractionId, hub_interaction_on_walk,
};
use solomon_sim::hub::regions::HubRegion;

#[test]
fn walking_into_each_available_npc_opens_that_conversation() {
    let availability = HubInteractionAvailability {
        skorcha_position: Some(Vec2::new(669.0, 705.5)),
        skorcha_variant: Some(0),
        story_office: true,
    };
    for id in HubInteractionId::ALL {
        let geometry = id.definition(true).geometry;
        let radius = geometry.range_radius.unwrap_or(geometry.radius) + 25.0;
        let position = Vec2::new(geometry.position.x, geometry.position.y + radius + 0.1);
        assert_eq!(
            hub_interaction_on_walk(geometry.region, position, Vec2::new(0.0, -1.0), availability),
            Some(id),
            "{id:?} must respond to body contact"
        );
        for delta in [Vec2::ZERO, Vec2::new(0.0, 1.0), Vec2::new(1.0, 0.0)] {
            assert_ne!(
                hub_interaction_on_walk(geometry.region, position, delta, availability),
                Some(id),
                "{id:?} must not open from idle, leaving or tangential movement"
            );
        }
    }
}

#[test]
fn interaction_range_alone_and_unavailable_actors_do_not_start_a_conversation() {
    let availability = HubInteractionAvailability::default();
    assert_eq!(
        hub_interaction_on_walk(
            HubRegion::Courtyard,
            Vec2::new(895.5, 495.5),
            Vec2::new(0.0, -1.0),
            availability
        ),
        None
    );
    assert_eq!(
        hub_interaction_on_walk(
            HubRegion::Courtyard,
            Vec2::new(669.0, 740.6),
            Vec2::new(0.0, -1.0),
            availability
        ),
        None
    );
    assert_eq!(
        hub_interaction_on_walk(
            HubRegion::Office,
            Vec2::new(566.0, 775.1),
            Vec2::new(0.0, -1.0),
            availability
        ),
        None
    );
}
