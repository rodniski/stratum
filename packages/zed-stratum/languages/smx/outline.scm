(state "state" @context name: (identifier) @name) @item
(derived "derived" @context name: (identifier) @name) @item

(view "view" @name) @item
(style "style" @name) @item

(for_statement "for" @context list: (expression) @name) @item
(element name: (component_name) @name) @item
(element name: (tag_name) @name . (class_name)? @context) @item
