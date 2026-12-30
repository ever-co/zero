//! Spec 066 T006. The same action values are valid with either native host.
use ever_zero_agent::{Answer, Choice, InputKind, InputRequest, Interaction, cards::*};
use serde::Deserialize;

#[derive(Deserialize)]
struct Row {
    id: String,
    kind: String,
    route: String,
    prompt: String,
    options: Vec<Choice>,
    actions: Vec<String>,
}

#[test]
fn private_controls_bind_the_current_prompt_and_destination() {
    let rows: Vec<Row> = serde_json::from_str(include_str!(
        "../../../docs/specs/066-conversation-channels/cards.json"
    ))
    .unwrap();
    for row in rows {
        let mut context = CardContext {
            private: true,
            route: &row.route,
            now_ms: 1,
        };
        let kind = if row.kind == "approval" {
            InputKind::Approval
        } else {
            InputKind::Question {
                choices: row.options.clone(),
            }
        };
        let mut current = Interaction {
            id: row.id,
            receipt: "private".into(),
            request: InputRequest {
                prompt: row.prompt,
                kind,
            },
            expires_at_ms: 30,
        };
        let card = private_card(&context, &current).unwrap();
        assert_eq!(
            card.controls.iter().map(|c| &c.action).collect::<Vec<_>>(),
            row.actions.iter().collect::<Vec<_>>()
        );
        for (index, action) in row.actions.iter().enumerate() {
            let text = row.options.is_empty().then_some("Written answer");
            match private_answer(&context, &current, action, text).unwrap() {
                Answer::Option(value) => assert_eq!(value, row.options[index].id),
                Answer::Text(value) => assert_eq!(Some(value), text),
            }
            assert!(private_answer(&context, &current, action, Some(" ")).is_none());
            assert!(
                private_answer(
                    &CardContext {
                        route: "other",
                        ..context
                    },
                    &current,
                    action,
                    text
                )
                .is_none()
            );
            assert!(
                private_answer(
                    &CardContext {
                        private: false,
                        ..context
                    },
                    &current,
                    action,
                    text
                )
                .is_none()
            );
            assert!(
                private_answer(
                    &CardContext {
                        now_ms: 30,
                        ..context
                    },
                    &current,
                    action,
                    text
                )
                .is_none()
            );
        }
        current.request.prompt.push('!');
        assert!(
            private_answer(
                &context,
                &current,
                &row.actions[0],
                row.options.is_empty().then_some("Answer")
            )
            .is_none()
        );
        current.request.kind = InputKind::Budget { max_tokens: 5 };
        assert!(private_card(&context, &current).is_none());
        current.request.kind = InputKind::SignIn {
            connection: "account".into(),
        };
        context.private = false;
        assert!(private_card(&context, &current).is_none());
    }
}
