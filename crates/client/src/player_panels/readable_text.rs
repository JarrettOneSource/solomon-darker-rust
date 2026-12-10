//! Outline text for conversations, using the authored wrapping and baseline positions.

use egui::{Color32, FontFamily, FontId, Painter, TextFormat, pos2};
use solomon_sim::ui_text::{UiTextAlign, UiTextLayout, ui_font};

use crate::gpu_ui::UiFrame;

pub(super) fn paint(
    frame: &UiFrame<'_>,
    painter: &Painter,
    layout: &UiTextLayout,
    align: UiTextAlign,
) {
    let display_scale =
        frame.ctx.layer_transform_to_global(painter.layer_id()).unwrap_or_default().scaling.abs();
    let mut glyphs = layout.glyphs.iter().peekable();
    for line in &layout.lines {
        let mut job = egui::text::LayoutJob::default();
        let mut style = glyphs.peek().copied();
        let mut run = String::new();
        let mut format = TextFormat::default();
        for character in line.text.chars() {
            if glyphs.peek().is_some_and(|glyph| glyph.character == character) {
                style = glyphs.next();
            }
            let Some(glyph) = style else { continue };
            let color = frame.filtered_color(Color32::from_rgba_unmultiplied(
                (glyph.tint >> 16) as u8,
                (glyph.tint >> 8) as u8,
                glyph.tint as u8,
                (glyph.alpha * 255.0).round().clamp(0.0, 255.0) as u8,
            ));
            let family = if glyph.italic { "Alegreya Italic" } else { "Alegreya" };
            let next_format = TextFormat {
                font_id: FontId::new(
                    (ui_font(layout.font).metrics[0] * glyph.scale) as f32 * display_scale,
                    FontFamily::Name(family.into()),
                ),
                color,
                ..Default::default()
            };
            if next_format != format && !run.is_empty() {
                job.append(&run, 0.0, format);
                run.clear();
            }
            format = next_format;
            run.push(character);
        }
        job.append(&run, 0.0, format);
        let galley = painter.layout_job(job);
        if galley.is_empty() {
            continue;
        }
        // Rasterize at the final UI scale, then place the shape in design coordinates.
        // Fit wider outline metrics inside the authored line's existing frame and clip.
        let scale = (line.width as f32 / galley.size().x).min(1.0 / display_scale);
        let baseline = galley.rows[0].pos.y + galley.rows[0].glyphs[0].pos.y;
        let mut shape = egui::epaint::TextShape::new(egui::Pos2::ZERO, galley, Color32::WHITE);
        shape.transform(egui::emath::TSTransform::from_scaling(scale));
        let remaining_width = line.width as f32 - shape.galley.size().x;
        let offset = match align {
            UiTextAlign::Left => 0.0,
            UiTextAlign::Center => remaining_width / 2.0,
            UiTextAlign::Right => remaining_width,
        };
        shape.pos = pos2(line.x as f32 + offset, line.baseline_y as f32 - baseline * scale);
        painter.add(shape);
    }
}
